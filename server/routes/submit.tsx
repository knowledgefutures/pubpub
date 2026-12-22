import { Router } from 'express';

import { canCreateSubmission } from 'server/submission/permissions';
import { createSubmission } from 'server/submission/queries';
import { ForbiddenError, handleErrors } from 'server/utils/errors';
import { getPub } from 'server/utils/queryHelpers';
import { redirectToLogin } from 'server/utils/redirectToLogin';
import { hostIsValid } from 'server/utils/routes';

export const router = Router();

router.get(['/submit/:submissionWorkflowId'], async (req, res, next) => {
	try {
		if (!hostIsValid(req, 'community')) {
			return next();
		}
		if (req.user) {
			const { id: userId } = req.user;
			const { submissionWorkflowId } = req.params;
			if (await canCreateSubmission({ userId, submissionWorkflowId })) {
				const submission = await createSubmission({ userId, submissionWorkflowId });
				const pub = await getPub({ id: submission.pubId });
				return res.redirect(`/pub/${pub.slug}`);
			}
			throw new ForbiddenError();
		}
		return redirectToLogin(req, res);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});
