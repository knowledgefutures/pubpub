import { vi } from 'vitest';

import { kfSessionCheckMiddleware } from '../kfSessionCheck';

const { checkKfSession } = vi.hoisted(() => ({ checkKfSession: vi.fn() }));
vi.mock('server/kf/sessionCheck', () => ({ checkKfSession }));

const userAfterCheck = async (isValid: boolean) => {
	checkKfSession.mockResolvedValueOnce(isValid);
	const req: any = { user: { id: 'user-id' } };
	await kfSessionCheckMiddleware()(req, {} as any, vi.fn());
	return req.user;
};

describe('kfSessionCheckMiddleware', () => {
	it('signs every request of an ended session out', async () => {
		expect(await userAfterCheck(true)).toEqual({ id: 'user-id' });
		expect(await userAfterCheck(false)).toBeUndefined();
	});
});
