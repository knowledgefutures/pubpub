import { useCallback, useState } from 'react';

import { apiFetch } from 'client/utils/apiFetch';

/** Opens a community on its own host with superadmin rights there for an hour. */
export const useStaffVisit = () => {
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const startVisit = useCallback(async (community: string) => {
		setIsLoading(true);
		setError(null);
		try {
			const { url } = await apiFetch.post<{ url: string }>('/auth/staff-visit', {
				community,
			});
			window.location.assign(url);
		} catch (err: any) {
			setError(err?.error ?? err?.message ?? 'Failed to start the visit.');
			setIsLoading(false);
		}
	}, []);

	return { startVisit, isLoading, error };
};
