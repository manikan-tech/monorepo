const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"];

const rank = (label: string) => {
    const i = SIZE_ORDER.indexOf(label);
    return i === -1 ? SIZE_ORDER.length : i;
};

/** Small to large. The database returns rows in no fixed order, and editing a
 *  size can move it, so sort before showing them. Unknown labels go last. */
export function sortBySize<T extends { sizeLabel: string }>(variants: T[]): T[] {
    return [...variants].sort((a, b) => rank(a.sizeLabel) - rank(b.sizeLabel));
}
