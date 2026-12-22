import { getViewerInCommunity } from 'server/requestLimits';
import { getScope } from 'server/utils/queryHelpers';

export const collectionUpdatePremission = [
	'title',
	'slug',
	'isRestricted',
	'isPublic',
	'pageId',
	'metadata',
	'readNextPreviewSize',
	'layout',
	'layoutAllowsDuplicatePubs',
	'avatar',
] as const;

export const canViewCollection = async ({
	userId,
	collection,
}: {
	userId?: string | null;
	collection: { id: string; communityId: string; isPublic?: boolean | null };
}) => {
	if (collection.isPublic) {
		return true;
	}
	const { activePermissions } = await getScope({
		collectionId: collection.id,
		loginId: await getViewerInCommunity(userId, collection.communityId),
	});
	return activePermissions.canView;
};

export const getPermissions = async ({
	userId = null,
	communityId = null,
	collectionId = null,
}: {
	userId?: string | null;
	communityId?: string | null;
	collectionId?: string | null;
}): Promise<Permissions> => {
	if (!userId) {
		return {};
	}
	const scopeData = await getScope({
		communityId,
		collectionId,
		loginId: userId,
	});
	const isAuthenticated = scopeData.activePermissions.canManage;
	const canAdmin =
		scopeData.activePermissions.canAdmin || scopeData.activePermissions.isSuperAdmin;
	if (!scopeData.elements.activeCollection) {
		return { create: isAuthenticated };
	}

	return {
		create: isAuthenticated,
		update: isAuthenticated ? collectionUpdatePremission : (false as const),
		destroy: isAuthenticated,
		collectionExport: canAdmin,
	};
};

export type Permissions = {
	create?: boolean;
	update?: false | typeof collectionUpdatePremission;
	destroy?: boolean;
	collectionExport?: boolean;
};
