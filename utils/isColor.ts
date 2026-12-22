import Color from 'color';

const colorPattern = /^(#[0-9a-f]{3,8}|[a-z]{1,30}|(rgb|hsl)a?\([\d\s.,%/+-]{1,60}\))$/i;

/** Whether a value is a hex, rgb(), hsl(), or named color. */
export const isColor = (value: unknown): value is string => {
	if (typeof value !== 'string' || !colorPattern.test(value)) {
		return false;
	}
	try {
		Color(value);
		return true;
	} catch {
		return false;
	}
};
