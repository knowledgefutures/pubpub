import crypto from 'crypto';

import { env } from 'server/env';

export const getHashedUserId = (user: { id: string }) =>
	crypto.createHmac('sha256', env.JWT_SIGNING_SECRET).update(`pp-lic:${user.id}`).digest('hex');

export const getPPLic = (user: { id: string }) => `pp-li-${getHashedUserId(user)}`;
