import { Router } from 'express';

import { Digest } from 'components/Email';
import { getDigestData, renderEmail } from 'server/utils/email/digest';
import { handleErrors } from 'server/utils/errors';
import { getInitialData } from 'server/utils/initData';
import { hostIsValid } from 'server/utils/routes';
import { isProd } from 'utils/environment';

export const router = Router();

const templates = {
	digest: {
		prepData: getDigestData,
		component: Digest,
	},
};

router.get('/email/:templateSlug', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req, { isDashboard: true });
		const {
			communityData: community,
			loginData: { id: userId },
		} = initialData;
		const { templateSlug } = req.params;
		if (!hostIsValid(req, 'community') || isProd() || !userId || !(templateSlug in templates)) {
			return next();
		}
		const { component, prepData } = templates[templateSlug];
		return res.send(
			renderEmail(
				component({
					community,
					...(await prepData({
						scope: initialData.scopeData.scope,
						user: initialData.loginData,
					})),
				}),
			),
		);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});
