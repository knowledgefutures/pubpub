import { Router } from 'express';
import passport from 'passport';

export const router = Router();

router.get(
	'/auth/zotero',
	(req, res, next) => (req.user ? next() : res.redirect('/legal/settings')),
	passport.authenticate('zotero', { state: 'test' }),
);

// callback route for zotero to redirect to
// hand control to passport to use code to grab profile info
router.get('/auth/zotero/redirect', (req, res, next) => {
	if (!req.user) {
		return res.redirect('/legal/settings');
	}
	return passport.authenticate('zotero', {
		failureRedirect: '/legal/settings?integration=fail',
		successRedirect: '/legal/settings?integration=success',
	})(req, res, next);
});
