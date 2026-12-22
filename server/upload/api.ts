import type { AppRouteOptions } from '@ts-rest/express';

import type { contract } from 'utils/api/contract';

import bb from 'busboy';
import mime from 'mime-types';
import uuid from 'uuid';

import { env } from 'server/env';
import { contextFromUser, notify } from 'server/spamTag/notifications';
import { isSuspiciousUploadKey } from 'server/spamTag/uploadScamKeywords';
import { upsertSpamTag } from 'server/spamTag/userQueries';
import { BadRequestError } from 'server/utils/errors';
import { createPubPubS3Client } from 'server/utils/s3';
import { mimeTypeSchema } from 'utils/api/schemas/upload';
import { ensureUserIsCommunityAdmin } from 'utils/ensureUserIsCommunityAdmin';
import { generateHash } from 'utils/hashes';

/** A key under the uploader's own prefix, so the file can be imported later. */
export const generateFileNameForUpload = (
	file: string,
	{ communityId, userId }: { communityId: string; userId: string },
) => {
	const extension =
		(file !== undefined ? file.split('.').pop() : 'jpg')
			?.replace(/[^A-Za-z0-9]/g, '')
			.slice(0, 10) || 'bin';
	const random = Math.floor(Math.random() * 8);
	const now = new Date().getTime();
	return `c${communityId}/u${userId}/${generateHash(8)}${random}${now}.${extension}`;
};

/**
 * This is here because the default test enviroment does not have the AWS keys set. Only runs if you
 * are integration testing
 */
if (
	env.NODE_ENV === 'test' &&
	env.INTEGRATION_TESTING &&
	(!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY)
) {
	require('../../config');
}

const s3Client = createPubPubS3Client({
	accessKeyId: env.AWS_ACCESS_KEY_ID,
	secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
	bucket: 'assets.pubpub.org',
	ACL: 'public-read',
});

const isDefaultMimeType = (mimeType: string | undefined): boolean =>
	mimeType === 'application/octet-stream' || !mimeType;

const defaultFilenames = ['blob', 'file'] as const;

const isDefaultFileName = (name: string | undefined): boolean =>
	defaultFilenames.some((defaultName) => name === defaultName) || !name;

const inferMimeTypeFromFileName = (filename: string | undefined): string => {
	if (!filename) {
		return 'application/octet-stream';
	}
	const inferredMime = mime.lookup(filename);
	return inferredMime || 'application/octet-stream';
};

const generateFileNameFromMimeType = (mimeType: string): string =>
	`${uuid()}.${mime.extension(mimeType)}`;

const validateMimeType = (mimeType: string): void => {
	try {
		mimeTypeSchema.parse(mimeType);
	} catch (_err: any) {
		throw new Error(`Invalid mime type: ${mimeType}`);
	}
};

const validateFileNameAndMimeType = ({
	filename,
	mimeType,
}: {
	filename?: string;
	mimeType?: string;
}): { filename: string; mimeType: string } => {
	switch (true) {
		/**
		 * Filename === undefined || 'blob' and mimetype === undefined ||
		 * 'application/octect-stream' Exit, because we will not be able to properly set the
		 * mimetype or filename which makes donwloading the file from AWS weird
		 */
		case isDefaultMimeType(mimeType) && isDefaultFileName(filename): {
			throw new Error('No filename or mimetype provided');
		}
		/** No mimetype provided or it's `application/octet-stream`, infer from filename */
		case isDefaultMimeType(mimeType) && !isDefaultFileName(filename): {
			mimeType = inferMimeTypeFromFileName(filename);
			break;
		}
		/**
		 * Mimetype provided, no filename provided or filename = 'blob' || 'file', generate filename
		 * from mimetype
		 */
		case !isDefaultMimeType(mimeType) && isDefaultFileName(filename): {
			filename = generateFileNameFromMimeType(mimeType as string);
			break;
		}
		/** Both mimetype and filename provided, do nothing */
		default:
			break;
	}

	validateMimeType(mimeType as string);

	return { filename: filename as string, mimeType: mimeType as string };
};

export const uploadRouteImplementation: AppRouteOptions<typeof contract.upload.file> = {
	handler: async ({ req }) => {
		const community = await ensureUserIsCommunityAdmin(req);
		const userId = (req.user as { id: string }).id;

		const busboy = bb({ headers: req.headers });

		const result: Promise<{ url: string; key: string; size: number }> = new Promise(
			(resolve, reject) => {
				let hasFile = false;
				busboy.on('error', reject);
				busboy.on('close', () => {
					if (!hasFile) {
						reject(new Error('No file'));
					}
				});
				busboy.on('file', async (fieldname, file, { filename, mimeType }) => {
					hasFile = true;
					file.on('error', reject);
					try {
						const {
							filename: possiblyDerivedFilename,
							mimeType: possiblyDerivedMimeType,
						} = validateFileNameAndMimeType({
							filename,
							mimeType,
						});

						const key = generateFileNameForUpload(possiblyDerivedFilename, {
							communityId: community.id,
							userId,
						});

						let size = 0;
						await s3Client.uploadFileSplit(key, file, {
							contentType: possiblyDerivedMimeType,
							progressCallback: (progress) => {
								// the pubpub fronted returns the size of the file
								// so we are mimicing that here
								size = progress.loaded ?? 0;
							},
						});

						const user = req.user as
							| { id: string; email?: string; fullName?: string }
							| undefined;
						if (
							user &&
							(isSuspiciousUploadKey(possiblyDerivedFilename) ||
								isSuspiciousUploadKey(key))
						) {
							upsertSpamTag({ userId: user.id })
								.then(({ user: u }) =>
									notify('suspicious-upload', {
										...contextFromUser(u),
										uploadKey: key,
									}),
								)
								.catch(() => {
									// best-effort, don't fail the upload
								});
						}

						resolve({ url: `https://assets.pubpub.org/${key}`, size, key });
					} catch (err: any) {
						reject(err);
					}
				});
			},
		);

		req.pipe(busboy);
		try {
			const bod = await result;
			return {
				status: 201,
				body: bod,
			};
		} catch (err: any) {
			throw new BadRequestError(err);
		}
	},
};
