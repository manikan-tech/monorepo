import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import MeasurementSlider from './MeasurementSlider'
import TryOnViewer from './TryOnViewer'
import InteractiveGuide from './InteractiveGuide'
import OutfitLayerCard from './OutfitLayerCard'
import { generateDressedAvatar, processWidgetFit } from '../lib/api'
import { recommendSize } from '../lib/recommendSize'
import { getLayerableGarment, wearGarment, removeGarment } from '../lib/outfit'
import { fetchProduct, fetchColorSiblings } from '../lib/products'
import { FIT_COLORS, STATE_TEXT, wontGoOn, zoneName, zoneText } from '../lib/fit'

/* ─────────────────────────────────────────────────────────────────────────
   Manikan Widget — Multi-step SDK integration modal

   Flow:
     Step 0: Welcome (first-time user)
     Step 1: Body measurements (first-time user)
     Step 2: Generating body model
     Step 3: Size selection + 3D try-on
   ───────────────────────────────────────────────────────────────────────── */

// Check localStorage for existing profile
function getSavedProfile() {
  try {
    const saved = localStorage.getItem('manikan_profile')
    return saved ? JSON.parse(saved) : null
  } catch { return null }
}
function saveProfile(profile) {
  localStorage.setItem('manikan_profile', JSON.stringify(profile))
}

export default function ManikanWidget({ product: initialProduct, onClose }) {
  const savedProfile = getSavedProfile()
  const isReturningUser = savedProfile?.has_avatar

  // Primary product state
  const [product, setProduct] = useState(initialProduct)
  const [primaryColorSiblings, setPrimaryColorSiblings] = useState([])

  useEffect(() => {
    let mounted = true
    fetchColorSiblings(product.id).then(res => {
      if (mounted) setPrimaryColorSiblings(res.siblings || [])
    }).catch(err => console.error('[ManikanWidget] Failed to fetch primary colors:', err))
    return () => { mounted = false }
  }, [product.id])

  // Steps: 0=welcome, 1=measurements, 2=generating, 3=tryon
  const [step, setStep] = useState(isReturningUser ? 3 : 0)
  const [sex, setSex] = useState(savedProfile?.sex || 'male')
  const [height, setHeight] = useState(savedProfile?.height_cm || 175)
  const [weight, setWeight] = useState(savedProfile?.weight_kg || 75)
  const [chest, setChest] = useState(savedProfile?.chest_cm || 96)
  const [waist, setWaist] = useState(savedProfile?.waist_cm || 82)
  const [hips, setHips] = useState(savedProfile?.hips_cm || 96)

  const localRecommendedSize = useMemo(
    () => recommendSize({ category: product.category, sizes: product.sizes, chest, waist }),
    [chest, waist, product.sizes, product.category],
  )

  const [fitResult, setFitResult] = useState(null)
  // What the 3D fit measured on this body: one report per garment worn.
  const [fitReports, setFitReports] = useState([])
  const fit = fitReports.find((r) => (r.category === 'pants') === (product.category === 'pants')) || null
  const otherFit = fitReports.find((r) => r !== fit) || null
  const advisedSize = fitResult?.recommendation?.recommendedSize || localRecommendedSize
  // A size chart only knows one number of the body. When the garment itself turns
  // out too tight there, the size that was measured to fit wins.
  const measuredState = fit?.sizes?.[advisedSize]
  const noSizeFits = !!fit?.sizes && !fit.best
  const recommendedSize = fit?.best && (measuredState === 'no' || measuredState === 'tight')
    ? fit.best : advisedSize

  const [selectedSize, setSelectedSize] = useState(() => isReturningUser ? recommendedSize : 'M')
  const [tryOnUrl, setTryOnUrl] = useState(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState(null)
  const [guideRestartToken, setGuideRestartToken] = useState(0)
  const previousUrlRef = useRef(null)
  // Until the shopper picks a size, the try-on may move to the one measured to fit.
  const sizePickedRef = useRef(false)

  // What the shopper already has on from an earlier product, if it can be
  // layered with this one (a top with a bottom). Read once on mount so it
  // can't change underneath an in-flight render.
  const [wornGarment] = useState(() => getLayerableGarment(product.id, product.category))
  // Default ON: the shopper put that garment on deliberately, so silently
  // removing it when they open the next product is the surprising behaviour.
  const [keepWearing, setKeepWearing] = useState(true)
  // User's current selection for the layered garment — starts from the
  // session outfit and can be changed via OutfitLayerCard without touching
  // any 3D pipeline code (same product_id + size goes into also_wear).
  const [layerOverride, setLayerOverride] = useState(null)

  const sizeKeys = Object.keys(product.sizes)
  const currentSpecs = product.sizes[selectedSize]
  // Which four measurements to show depends on the category — a pants variant
  // has no chest/sleeve/shoulder, and rendering those printed four blanks.
  const specRows = (product.category === 'pants'
    ? [
        ['Waist cm', 'waist_width_cm'],
        ['Hip cm', 'hip_width_cm'],
        ['Inseam cm', 'inseam_cm'],
        ['Rise cm', 'rise_cm'],
      ]
    : [
        ['Chest cm', 'chest_width_cm'],
        ['Length cm', 'body_length_cm'],
        ['Sleeve cm', 'sleeve_length_cm'],
        ['Shoulder cm', 'shoulder_width_cm'],
      ]
  ).map(([label, key]) => ({ label, value: currentSpecs?.[key] ?? '—' }))

  // Generate dressed avatar
  // `layerOn` is passed EXPLICITLY rather than read from `keepWearing`.
  // setState is async, so a handler that flips the checkbox and immediately
  // regenerates would otherwise render with the PREVIOUS value -- which
  // inverted the toggle: unchecking still showed both, re-checking showed one.
  const generateTryOn = useCallback(async (size, layerOn, layerOverrideArg, activeProductArg) => {
    const useLayer = layerOn === undefined ? keepWearing : layerOn
    const effProduct = activeProductArg || product
    setIsGenerating(true)
    setError(null)

    try {
      // layerOverrideArg takes priority over the state-based override,
      // which takes priority over the original wornGarment. This chain
      // lets callers pass an explicit override (for state-sync timing)
      // while the default still works for checkbox toggles.
      const effectiveLayer = layerOverrideArg || layerOverride || wornGarment
      const layerWith = useLayer && effectiveLayer ? effectiveLayer : null
      const url = await generateDressedAvatar({
        product_id: effProduct.id,
        size,
        sex,
        height_cm: height,
        weight_kg: weight,
        chest_cm: chest,
        waist_cm: waist,
        hips_cm: hips,
        recommended_size: recommendedSize,
        // Only ids/sizes travel; the Store re-resolves the garment from the DB.
        ...(layerWith
          ? { also_wear: { product_id: layerWith.product_id, size: layerWith.size } }
          : {}),
      })

      if (previousUrlRef.current) {
        URL.revokeObjectURL(previousUrlRef.current)
      }
      previousUrlRef.current = url
      setTryOnUrl(url)
      // Record what is now actually on the body, so the NEXT product can
      // offer to layer with it. Both slots are updated, because a layered
      // render means the shopper really is wearing both.
      wearGarment(effProduct.category, {
        product_id: effProduct.id, size, name: effProduct.name,
        color_hex: effProduct.color_hex, color_name: effProduct.color_name,
      })
      if (layerWith) {
        wearGarment(layerWith.category, {
          product_id: layerWith.product_id,
          size: layerWith.size,
          name: layerWith.name,
          color_hex: layerWith.color_hex,
          color_name: layerWith.color_name,
        })
      } else if (wornGarment) {
        // Rendered on its own -> that other garment is off.
        removeGarment(wornGarment.category)
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        // TOO_SMALL is a real fit verdict, not a transient failure: the body
        // service refuses a garment more than 25cm smaller than the body.
        // "Please try again" is useless advice for it -- retrying can never
        // succeed. Name the actual problem and point at a size that fits.
        if (err.message === 'TOO_SMALL') {
          const suggestion = recommendedSize && recommendedSize !== size
            ? ` Try ${recommendedSize}.`
            : ''
          setError(`Size ${size} is too small for your measurements.${suggestion}`)
        } else {
          console.error('Try-On Error:', err)
          setError('Failed to generate virtual try-on. Please try again.')
        }
      }
    } finally {
      setIsGenerating(false)
    }
  }, [sex, height, weight, chest, waist, hips, product, recommendedSize,
      keepWearing, wornGarment, layerOverride])

  // Handle "Generate My Body Model" click
  const handleGenerateBody = async () => {
    setStep(2) // show generating
    setError(null)
    setIsGenerating(true)

    const profile = {
      sex, height_cm: height, weight_kg: weight,
      chest_cm: chest, waist_cm: waist, hips_cm: hips,
      has_avatar: true,
    }
    saveProfile(profile)

    const measurements = { heightCm: height, weightKg: weight, chestCm: chest, waistCm: waist, hipsCm: hips }
    try {
      console.info('[Manikan Widget] Sending measurements to Store orchestrator', { productId: product.id })
      // The size advice is a separate service with its own key and plan. A shop
      // that has only the 3D try-on is refused there, and that must not stop the
      // 3D fit: the size then comes from the garment's own measurements.
      const result = await processWidgetFit({ productId: product.id, measurements })
        .catch((err) => {
          if (!product.isTryOnEnabled) throw err
          console.warn('[Manikan Widget] No size advice, using the size chart:', err.message)
          return null
        })
      setFitResult(result)
      const serverSize = result?.recommendation?.recommendedSize
      const size = serverSize && product.sizes[serverSize] ? serverSize : localRecommendedSize
      setSelectedSize(size)
      console.info('[Manikan Widget] Orchestrator fit result received', {
        productId: product.id,
        recommendedSize: serverSize ?? null,
        hasBodyScene: Boolean(result?.body3d?.meshData),
      })

      // The current Store contract may return scene metadata, a URL, or no
      // scene if its optional body service is unavailable. Reuse the existing
      // Store-backed GLB path only in that last case so R3F remains useful.
      const meshData = result?.body3d?.meshData
      const modelUrl = typeof meshData === 'string'
        ? meshData
        : meshData?.modelUrl || meshData?.glbUrl || null
      if (modelUrl) {
        setTryOnUrl(modelUrl)
      } else if (product.isTryOnEnabled) {
        await generateTryOn(size)
      }
      setStep(3)
    } catch (err) {
      console.error('[Manikan Widget] Store orchestrator failed', err)
      setError(err.message || 'Could not calculate your fit. Please try again.')
      setStep(1)
    } finally {
      setIsGenerating(false)
    }
  }

  // Handle size change in try-on view
  const handleSizeChange = async (size) => {
    sizePickedRef.current = true
    setSelectedSize(size)
    await generateTryOn(size)
  }

  // Handle primary color change
  const handlePrimaryColorChange = async (sibling) => {
    setIsGenerating(true)
    setError(null)
    try {
      const fullProduct = await fetchProduct(sibling.id)
      setProduct(fullProduct)
      // Switch to a valid size if current size isn't available
      const newSizeKeys = Object.keys(fullProduct.sizes)
      const newSize = newSizeKeys.includes(selectedSize) ? selectedSize : newSizeKeys[0]
      setSelectedSize(newSize)
      // Trigger new 3D try-on immediately with the newly fetched product
      await generateTryOn(newSize, keepWearing, layerOverride, fullProduct)
    } catch (err) {
      console.error('[ManikanWidget] Failed to switch primary product color:', err)
      setError('Failed to switch color.')
      setIsGenerating(false)
    }
  }

  // Cleanup URLs on unmount
  useEffect(() => {
    return () => {
      if (previousUrlRef.current) URL.revokeObjectURL(previousUrlRef.current)
    }
  }, [])

  // Auto-generate for returning users. `!error` is load-bearing: without it,
  // a FAILED generation also leaves tryOnUrl null and isGenerating false, so
  // this effect's own condition stays true and it immediately retries --
  // forever, since every retry fails the same way. That was a real, live bug
  // (confirmed: 487 requests to /api/tryon in 30 seconds, spinner stuck the
  // whole time) -- `saveProfile()` in handleGenerateBody runs BEFORE the
  // first try-on request even resolves, so `isReturningUser` is already true
  // by the very next render, including on that very first request's own
  // failure. `error` is cleared at the start of every real attempt and set
  // on failure, so it cleanly distinguishes "never tried" / "succeeded" from
  // "just failed" without adding new state.
  useEffect(() => {
    if (isReturningUser && step === 3 && !tryOnUrl && !isGenerating && !error) {
      const timer = setTimeout(() => generateTryOn(recommendedSize), 0)
      return () => clearTimeout(timer)
    }
  }, [isReturningUser, step, tryOnUrl, isGenerating, error, generateTryOn, recommendedSize])

  // The first size comes from the size chart. When the garment turns out tight or
  // too small in it and another size fits, open on that one. Only once, and never
  // after the shopper chose a size.
  useEffect(() => {
    const shown = fit?.sizes?.[selectedSize]
    if (sizePickedRef.current || isGenerating || !fit?.best || fit.best === selectedSize) return undefined
    if (fit.size !== selectedSize || (shown !== 'no' && shown !== 'tight')) return undefined
    const timer = setTimeout(() => {
      sizePickedRef.current = true
      setSelectedSize(fit.best)
      generateTryOn(fit.best)
    }, 0)
    return () => clearTimeout(timer)
  }, [fit, selectedSize, isGenerating, generateTryOn])

  return (
    <div className="mw-overlay" onClick={onClose}>
      <div className="mw-container" onClick={e => e.stopPropagation()}>
        {/* ── Header ─────────────────────────────────────────────────── */}
        <div className="mw-header">
          <div className="mw-header-brand">
            <div>
              <h2 className="mw-brand-name">Manikan</h2>
              <p className="mw-brand-sub">Virtual Try-On</p>
            </div>
          </div>
          <div className="mw-header-actions">
            <button
              onClick={() => setGuideRestartToken(token => token + 1)}
              className="mw-guide-restart"
              aria-label="Show the interactive 3D tutorial"
              title="3D tutorial"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <circle cx="12" cy="12" r="9" />
                <path strokeLinecap="round" d="M9.7 9a2.5 2.5 0 1 1 4.1 1.9c-.75.55-1.3 1.05-1.3 1.85M12.5 16.5h.01" />
              </svg>
            </button>
            <button onClick={onClose} className="mw-close" id="close-widget">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* ── Step indicator ─────────────────────────────────────────── */}
        {step < 3 && (
          <div className="mw-steps">
            {['Welcome', 'Measurements', 'Generate'].map((label, i) => (
              <div key={i} className={`mw-step ${step >= i ? 'active' : ''} ${step === i ? 'current' : ''}`}>
                <div className="mw-step-dot">{step > i ? '✓' : i + 1}</div>
                <span className="mw-step-label">{label}</span>
              </div>
            ))}
          </div>
        )}

        {/* ── Step Content ───────────────────────────────────────────── */}
        <div className="mw-body">

          {/* Step 0: Welcome */}
          {step === 0 && (
            <div className="mw-step-content animate-fade-in">
              <div className="mw-welcome">
                <div className="mw-welcome-icon">
                  <svg viewBox="0 0 100 180" fill="none" xmlns="http://www.w3.org/2000/svg" className="mw-welcome-body">
                    <defs>
                      <linearGradient id="wGrad" x1="50" y1="0" x2="50" y2="180" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.6" />
                        <stop offset="100%" stopColor="var(--color-accent-secondary)" stopOpacity="0.8" />
                      </linearGradient>
                    </defs>
                    <circle cx="50" cy="18" r="12" stroke="url(#wGrad)" strokeWidth="1.5" />
                    <line x1="50" y1="30" x2="50" y2="40" stroke="url(#wGrad)" strokeWidth="1.5" />
                    <path d="M30 40 L70 40 L65 100 L35 100 Z" stroke="url(#wGrad)" strokeWidth="1.5" strokeLinejoin="round" />
                    <path d="M30 40 L15 50 L10 80" stroke="url(#wGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M70 40 L85 50 L90 80" stroke="url(#wGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M40 100 L35 140 L30 175" stroke="url(#wGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M60 100 L65 140 L70 175" stroke="url(#wGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <h3 className="mw-welcome-title">Let's find your perfect fit</h3>
                <p className="mw-welcome-desc">
                  We'll create a 3D model of your body to show you exactly how this
                  <strong> {product.name}</strong> fits. It takes less than a minute.
                </p>
                <div className="mw-welcome-features">
                  <div className="mw-feature">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent)" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                    <span>Under 5 seconds</span>
                  </div>
                  <div className="mw-feature">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent)" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                    </svg>
                    <span>Private & secure</span>
                  </div>
                  <div className="mw-feature">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent)" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                    </svg>
                    <span>AI-powered accuracy</span>
                  </div>
                </div>
                <button onClick={() => setStep(1)} className="mw-primary-btn" id="start-measurements">
                  Get Started
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              </div>
            </div>
          )}

          {/* Step 1: Measurements */}
          {step === 1 && (
            <div className="mw-step-content animate-fade-in">
              <div className="mw-measurements">
                <h3 className="mw-section-title">Your Measurements</h3>
                <p className="mw-section-desc">Adjust the sliders to match your body. We'll use these to create your personalized 3D avatar.</p>

                {/* Sex toggle */}
                <div className="mw-sex-toggle" id="body-type-control">
                  <button
                    onClick={() => setSex('male')}
                    className={`mw-sex-btn ${sex === 'male' ? 'active' : ''}`}
                  >
                    Male
                  </button>
                  <button
                    onClick={() => setSex('female')}
                    className={`mw-sex-btn ${sex === 'female' ? 'active' : ''}`}
                  >
                    Female
                  </button>
                </div>

                <div className="mw-sliders" id="body-measurements">
                  <MeasurementSlider label="Height" unit="cm" value={height} onChange={setHeight} min={120} max={220}
                    icon={<svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m0-16l-3 3m3-3l3 3m-3 13l-3-3m3 3l3-3" /></svg>} />
                  <MeasurementSlider label="Weight" unit="kg" value={weight} onChange={setWeight} min={35} max={200}
                    icon={<svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m-7-9H4m16 0h1M7.05 7.05l-.7-.7m12.02.7l.7-.7M7.05 16.95l-.7.7m12.02-.7l.7.7" /><circle cx="12" cy="12" r="4" /></svg>} />
                  <MeasurementSlider label="Chest" unit="cm" value={chest} onChange={setChest} min={60} max={160}
                    icon={<svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4 8h16M4 8c0 4 3.5 8 8 8s8-4 8-8M4 8l2-4h12l2 4" /></svg>} />
                  <MeasurementSlider label="Waist" unit="cm" value={waist} onChange={setWaist} min={50} max={160}
                    icon={<svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 4c0 3 2 5 6 5s6-2 6-5M6 20c0-3 2-5 6-5s6 2 6 5" /></svg>} />
                  <MeasurementSlider label="Hips" unit="cm" value={hips} onChange={setHips} min={60} max={160}
                    icon={<svg className="w-4 h-4 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M8 6c-2 2-3 5-3 8 0 2 1 4 3 6M16 6c2 2 3 5 3 8 0 2-1 4-3 6M8 6h8" /></svg>} />
                </div>

                <button onClick={handleGenerateBody} className="mw-primary-btn" id="generate-body">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  Generate My Body Model
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Generating */}
          {step === 2 && (
            <div className="mw-step-content animate-fade-in">
              <GeneratingOverlay />
            </div>
          )}

          {/* Step 3: Try-On Viewer + Size Selection */}
          {step === 3 && (
            <div className="mw-step-content mw-tryon-step animate-fade-in">
              {/* ── Outfit layer banner: lives OUTSIDE the scrollable columns
                   so it is always fully visible regardless of scroll position. */}
              {wornGarment && (
                <div className="mw-outfit-strip" id="tryon-layer-card">
                  <OutfitLayerCard
                    wornGarment={wornGarment}
                    keepWearing={keepWearing}
                    isGenerating={isGenerating}
                    onToggle={(checked) => {
                      setKeepWearing(checked)
                      generateTryOn(selectedSize, checked)
                    }}
                    onLayerChange={(newLayer) => {
                      setLayerOverride(newLayer)
                      generateTryOn(selectedSize, true, newLayer)
                    }}
                  />
                </div>
              )}
              <div className="mw-tryon-layout">
                {/* Left: 3D Viewer */}
                <div className="mw-tryon-viewer" id="tryon-3d-viewer">
                  <TryOnViewer
                    modelUrl={tryOnUrl}
                    isLoading={isGenerating}
                    onFit={setFitReports}
                    notice={!isGenerating && (
                      <FitNotice
                        report={fit}
                        other={otherFit}
                        noSizeFits={noSizeFits}
                        better={noSizeFits ? null : recommendedSize}
                        onSize={handleSizeChange}
                      />
                    )}
                  />
                  {!product.isTryOnEnabled && !tryOnUrl && (
                    <p className="mw-3d-unavailable">A 3D garment preview is not available for this item yet. Your fit recommendation is still ready below.</p>
                  )}
                </div>

                {/* Right: Size controls */}
                <div className="mw-tryon-controls">

                  <div className="mw-tryon-product-info">
                    <img src={product.image} alt={product.name} className="mw-tryon-product-thumb" />
                    <div>
                      <h4 className="mw-tryon-product-name">{product.name}</h4>
                      <p className="mw-tryon-product-color">{product.color_name}</p>
                    </div>
                  </div>

                  {/* Primary Color Selection */}
                  {primaryColorSiblings.length > 0 && (
                    <div className="mw-tryon-size-section" style={{ marginBottom: 16 }} id="tryon-color-options">
                      <h4 className="mw-tryon-label">Select Color</h4>
                      <div className="mw-layer-card-colors">
                        <button
                          type="button"
                          disabled={isGenerating}
                          className="mw-layer-card-swatch active"
                          title="Current color"
                        >
                          <span
                            className="mw-layer-card-swatch-fill"
                            style={{ backgroundColor: product.color_hex || '#ccc' }}
                          />
                        </button>
                        {primaryColorSiblings.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => handlePrimaryColorChange(s)}
                            className="mw-layer-card-swatch"
                            title={s.name || 'Color variant'}
                          >
                            <span
                              className="mw-layer-card-swatch-fill"
                              style={{ backgroundColor: s.color_hex || '#ccc' }}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mw-tryon-size-section" id="tryon-size-options">
                    <h4 className="mw-tryon-label">Select Size</h4>
                    <div className="mw-tryon-size-pills">
                      {sizeKeys.map(size => (
                        <button
                          key={size}
                          onClick={() => handleSizeChange(size)}
                          disabled={isGenerating}
                          className={`mw-tryon-size-pill ${selectedSize === size ? 'active' : ''} ${size === recommendedSize && !noSizeFits ? 'recommended' : ''} ${fit?.sizes?.[size] === 'no' ? 'wont-go-on' : ''}`}
                          title={fit?.sizes?.[size] ? STATE_TEXT[fit.sizes[size]] : undefined}
                          aria-label={fit?.sizes?.[size] ? `${size}: ${STATE_TEXT[fit.sizes[size]]}` : size}
                          id={`tryon-size-${size}`}
                        >
                          {size}
                          {size === recommendedSize && !noSizeFits && <span className="mw-rec-dot" />}
                        </button>
                      ))}
                    </div>
                    {recommendedSize && !noSizeFits && (
                      <p className="mw-tryon-rec-text">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-success)" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        Manikan recommends <strong>{recommendedSize}</strong> for your body
                      </p>
                    )}
                  </div>


                  {fit && !isGenerating && <FitDetails report={fit} />}

                  {fitResult?.recommendation && recommendedSize === advisedSize && !noSizeFits && (
                    <section className="mw-fit-result" aria-live="polite">
                      <p className="mw-fit-result-kicker">AI Fit Result</p>
                      <strong className="mw-fit-result-size">
                        Recommended Size: {fitResult.recommendation.recommendedSize || 'No close match'}
                      </strong>
                      {typeof fitResult.recommendation.confidence === 'number' && (
                        <span className="mw-fit-result-confidence">
                          {Math.round(fitResult.recommendation.confidence * 100)}% confidence
                        </span>
                      )}
                      <p className="mw-fit-result-explanation">
                        {fitResult.recommendation.explanation || fitResult.recommendation.reasoning}
                      </p>
                    </section>
                  )}


                  {/* Garment specs for selected size */}
                  <div className="mw-tryon-specs">
                    <h4 className="mw-tryon-label">Size {selectedSize} Measurements</h4>
                    <div className="mw-tryon-spec-grid">
                      <div className="mw-tryon-spec">
                        <span className="mw-tryon-spec-val">{specRows[0].value}</span>
                        <span className="mw-tryon-spec-label">{specRows[0].label}</span>
                      </div>
                      <div className="mw-tryon-spec">
                        <span className="mw-tryon-spec-val">{specRows[1].value}</span>
                        <span className="mw-tryon-spec-label">{specRows[1].label}</span>
                      </div>
                      <div className="mw-tryon-spec">
                        <span className="mw-tryon-spec-val">{specRows[2].value}</span>
                        <span className="mw-tryon-spec-label">{specRows[2].label}</span>
                      </div>
                      <div className="mw-tryon-spec">
                        <span className="mw-tryon-spec-val">{specRows[3].value}</span>
                        <span className="mw-tryon-spec-label">{specRows[3].label}</span>
                      </div>
                    </div>
                  </div>

                  {error && (
                    <div className="mw-error">
                      <p>{error}</p>
                    </div>
                  )}

                  {/* Reset profile */}
                  <button
                    onClick={() => {
                      localStorage.removeItem('manikan_profile')
                      setStep(0)
                      setTryOnUrl(null)
                    }}
                    className="mw-reset-btn"
                  >
                    Reset Body Profile
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Footer ─────────────────────────────────────────────────── */}
        <div className="mw-footer">
          <span className="mw-footer-text">Powered by</span>
          <div className="mw-footer-logo">
            <span>Manikan</span>
          </div>
        </div>
      </div>
      <InteractiveGuide
        widgetStep={step}
        isGenerating={isGenerating}
        restartToken={guideRestartToken}
        hasLayer={!!wornGarment}
        hasColors={primaryColorSiblings.length > 0}
      />
    </div>
  )
}


/* ─────────────────────────────────────────────────────────────────────────
   Fit — what the 3D fit measured, in words and centimetres
   ───────────────────────────────────────────────────────────────────────── */
const STATE_COLOR = { no: FIT_COLORS[0][1], tight: FIT_COLORS[1][1], good: FIT_COLORS[3][1], loose: FIT_COLORS[5][1] }

/** Shown over the model when a garment does not go on this body. */
function FitNotice({ report, other, noSizeFits, better, onSize }) {
  const main = wontGoOn(report)
  const second = !main && wontGoOn(other)
  if (!main && !second) return null
  return (
    <div className="mw-fit-notice" role="status">
      <strong>{(main || second).title}</strong>
      <p>{(main || second).reason}</p>
      {main && better && (
        <button type="button" onClick={() => onSize(better)}>Try size {better}</button>
      )}
      {main && noSizeFits && <p>No size of this product goes on your measurements.</p>}
      {second && <p>That is the {other.category === 'pants' ? 'pair of trousers' : 'top'} you brought along.</p>}
    </div>
  )
}

function FitDetails({ report }) {
  return (
    <section className="mw-fit-details" aria-live="polite">
      <h4 className="mw-tryon-label">Fit on your body</h4>
      <p className="mw-fit-state">
        <span className="mw-fit-dot" style={{ background: STATE_COLOR[report.state] }} />
        {STATE_TEXT[report.state]}
      </p>
      <ul>
        {report.zones.map((z) => (
          <li key={z.zone}>
            <span className="mw-fit-dot" style={{ background: STATE_COLOR[z.state] }} />
            <span>{zoneName(z.zone)}</span>
            <strong>{zoneText(z)}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ─────────────────────────────────────────────────────────────────────────
   Generating Overlay — shown during body model creation
   ───────────────────────────────────────────────────────────────────────── */
const GENERATING_PHASES = [
  'Initialising body model…',
  'Analysing your proportions…',
  'Optimising shape parameters…',
  'Fitting the t-shirt…',
  'Rendering your avatar…',
]

function GeneratingOverlay() {
  const [phase, setPhase] = useState(0)

  useEffect(() => {
    const interval = setInterval(() => {
      setPhase(p => (p + 1) % GENERATING_PHASES.length)
    }, 1200)
    return () => clearInterval(interval)
  }, [])

  return (
    <div className="mw-generating">
      {/* Animated silhouette */}
      <div className="mw-gen-silhouette">
        <svg viewBox="0 0 100 180" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="genGrad" x1="50" y1="0" x2="50" y2="180" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.6" />
              <stop offset="50%" stopColor="var(--color-accent-bright)" stopOpacity="0.8" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.4" />
            </linearGradient>
            <filter id="genGlow">
              <feGaussianBlur stdDeviation="2" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <circle cx="50" cy="18" r="12" stroke="url(#genGrad)" strokeWidth="1.5" filter="url(#genGlow)" opacity="0.7" />
          <line x1="50" y1="30" x2="50" y2="40" stroke="url(#genGrad)" strokeWidth="1.5" opacity="0.5" />
          <path d="M30 40 L70 40 L65 100 L35 100 Z" stroke="url(#genGrad)" strokeWidth="1.5" strokeLinejoin="round" filter="url(#genGlow)" opacity="0.7" />
          <path d="M30 40 L15 50 L10 80" stroke="url(#genGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" />
          <path d="M70 40 L85 50 L90 80" stroke="url(#genGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" />
          <path d="M40 100 L35 140 L30 175" stroke="url(#genGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" />
          <path d="M60 100 L65 140 L70 175" stroke="url(#genGrad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" />
          <g className="loading-measure-lines">
            <line x1="25" y1="55" x2="75" y2="55" stroke="var(--color-accent-bright)" strokeWidth="0.8" strokeDasharray="3 3" opacity="0.4" />
            <line x1="30" y1="80" x2="70" y2="80" stroke="var(--color-accent-bright)" strokeWidth="0.8" strokeDasharray="3 3" opacity="0.4" />
            <line x1="32" y1="100" x2="68" y2="100" stroke="var(--color-accent-bright)" strokeWidth="0.8" strokeDasharray="3 3" opacity="0.4" />
          </g>
        </svg>

        {/* Scanning beam */}
        <div className="mw-gen-beam" />

        {/* Corner brackets */}
        <div className="mw-gen-bracket tl" />
        <div className="mw-gen-bracket tr" />
        <div className="mw-gen-bracket bl" />
        <div className="mw-gen-bracket br" />
      </div>

      <p className="mw-gen-phase" key={phase}>{GENERATING_PHASES[phase]}</p>

      <div className="mw-gen-progress">
        <div className="mw-gen-progress-bar" />
      </div>
    </div>
  )
}
