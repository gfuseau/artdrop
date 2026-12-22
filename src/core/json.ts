// isObject: whether a parsed JSON value is an object (not an array, not null).
export function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}
