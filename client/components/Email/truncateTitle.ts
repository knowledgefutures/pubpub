const MAX_TITLE_CHARS = 65;

export const truncateTitle = (str: string) =>
	str.length > MAX_TITLE_CHARS ? str.substr(0, MAX_TITLE_CHARS - 1) + '…' : str;
