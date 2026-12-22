import katex, { type KatexOptions } from 'katex';

const maxLength = 10_000;
const maxExpandedTokens = 20_000;

// KaTeX's own definition, the only built-in macro that repeats its argument
const pmb = '\\html@mathml{\\@binrel{#1}{\\mathrlap{#1}\\kern0.5px#1}}{\\mathbf{#1}}';

type Token = { text: string };
type MacroDefinition = {
	tokens: Token[];
	numArgs: number;
	delimiters?: string[][];
	unexpandable?: boolean;
};
type MacroContext = {
	consumeArgs: (numArgs: number, delimiters?: string[][]) => Token[][];
};

/** A place for a formula's own macros that adds up how many tokens they expand to. */
const createMacros = () => {
	let expandedTokens = 0;

	const addTokens = (count: number) => {
		expandedTokens += count;
		if (expandedTokens > maxExpandedTokens) {
			throw new Error('Macros expand to too many tokens');
		}
	};

	const countTokens = ({ tokens }: MacroDefinition, args: Token[][]) => {
		let count = tokens.length;
		// Token lists are stored in reverse, so an argument's number comes before its "#".
		tokens.forEach((token, index) => {
			if (token.text === '#') {
				count += args[Number(tokens[index - 1]?.text) - 1]?.length ?? 0;
			}
		});
		addTokens(count);
	};

	const counted =
		<Definition>(
			definition: Definition,
			count: (definition: Definition, args: Token[][]) => void,
		) =>
		(context: MacroContext) => {
			const { consumeArgs } = context;
			context.consumeArgs = (...params) => {
				context.consumeArgs = consumeArgs;
				const args = context.consumeArgs(...params);
				count(definition, args);
				return args;
			};
			return definition;
		};

	return new Proxy<Record<string, unknown>>(
		{ '\\pmb': counted(pmb, (_, [arg]) => addTokens(4 * arg.length)) },
		{
			set: (macros, name: string, value) => {
				const isExpandable = Array.isArray(value?.tokens) && !value.unexpandable;
				macros[name] = isExpandable ? counted(value, countTokens) : value;
				return true;
			},
		},
	);
};

export const renderToKatexString = (tex: string, options: KatexOptions) => {
	try {
		if (tex.length > maxLength) {
			throw new Error('Formula is too long');
		}
		return katex.renderToString(tex, { ...options, macros: createMacros() });
	} catch (_e: unknown) {
		return `<div class="parse-error">(math error)</div>`;
	}
};
