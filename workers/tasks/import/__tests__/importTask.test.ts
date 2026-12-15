import { ConversionError, conversionErrorMessage } from 'converter/protocol';
import { describe, expect, it, vi } from 'vitest';

import { storedTaskError } from 'workers/taskErrors';

import { importTask } from '../import';

const download = vi.hoisted(() => vi.fn());

vi.mock('../download', () => ({ downloadAndConvertFiles: download }));

describe('import errors', () => {
	it('report a fixed message, never what failed', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		download.mockRejectedValueOnce(new Error('pandoc: /tmp/x/secret.yaml: SECRET=value'));
		const output = await importTask({ sourceFiles: [], importerFlags: {} });
		expect(output).toEqual({
			error: {
				code: 'conversion_failed',
				message: conversionErrorMessage('conversion_failed'),
			},
		});
	});

	it('keep the converter error code', async () => {
		download.mockRejectedValueOnce(new ConversionError('too_large'));
		const output = await importTask({ sourceFiles: [], importerFlags: {} });
		expect(output).toEqual({
			error: { code: 'too_large', message: conversionErrorMessage('too_large') },
		});
	});

	it('are stored on failed tasks as fixed messages', () => {
		const error = new Error('pandoc: SECRET=value');
		expect(storedTaskError('import', error)).toEqual(
			conversionErrorMessage('conversion_failed'),
		);
		expect(storedTaskError('export', new ConversionError('timed_out'))).toEqual(
			conversionErrorMessage('timed_out'),
		);
		expect(storedTaskError('pushToUnderlay', error)).toEqual('pandoc: SECRET=value');
	});
});
