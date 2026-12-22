import type { IncludeOptions, ModelStatic } from 'sequelize';

/** Default scopes leave these columns out, so a query only loads the ones it names */
export const accessHashes = ['viewHash', 'editHash', 'reviewHash', 'commentHash'] as const;

/** Query attributes that load the access hashes of a model along with its other columns */
export const withAccessHashes = (model: ModelStatic<any>) => ({
	include: accessHashes.filter((name) => name in model.getAttributes()),
});

/**
 * Sequelize expands `attributes: { exclude, include }` on an included model before it applies that
 * model's default scope, so the access hashes have to be left out here as well.
 */
export const excludeAccessHashesFromIncludes = ({ include }: { include?: any }) => {
	for (const included of [include ?? []].flat() as IncludeOptions[]) {
		const { attributes } = included;
		if (attributes && !Array.isArray(attributes)) {
			included.attributes = {
				...attributes,
				exclude: [...(attributes.exclude ?? []), ...accessHashes],
			};
		}
		excludeAccessHashesFromIncludes(included);
	}
};
