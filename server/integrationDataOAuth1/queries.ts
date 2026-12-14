import { IntegrationDataOAuth1, ZoteroIntegration } from 'server/models';
import { NotFoundError } from 'server/utils/errors';

/** Destroys the OAuth data, provided it belongs to one of the actor's integrations */
export const destroyIntegrationDataOAuth1 = async (id: string, actorId: string) => {
	const owned = await ZoteroIntegration.findOne({
		where: { integrationDataOAuth1Id: id, userId: actorId },
		attributes: ['id'],
	});
	if (!owned) {
		throw new NotFoundError();
	}
	return IntegrationDataOAuth1.destroy({
		where: { id },
		actorId,
	});
};
