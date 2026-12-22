import { canActAsSuperAdmin } from 'server/user/queries';

export const canModifyLandingPageFeatures = ({ userId }: { userId: string }) => {
	return canActAsSuperAdmin({ userId });
};
