/**
 * Re-encrypt stored credentials from OLD_AES_ENCRYPTION_KEY to AES_ENCRYPTION_KEY. Reports by
 * default; writes only with --apply. Values already under the new key are left alone. With
 * --skip-unreadable, values neither key opens are reported and left as they are.
 *
 *   OLD_AES_ENCRYPTION_KEY=... npm run tools-prod rotateAesKey
 *   OLD_AES_ENCRYPTION_KEY=... npm run tools-prod rotateAesKey -- --apply
 */
import { env } from 'server/env';
import { DepositTarget, FtpTarget, UnderlayIntegration } from 'server/models';
import { sequelize } from 'server/sequelize';
import { aes256Decrypt, aes256Encrypt } from 'utils/crypto';

const apply = process.argv.includes('--apply');
const skipUnreadable = process.argv.includes('--skip-unreadable');
const oldKey = process.env.OLD_AES_ENCRYPTION_KEY ?? '';
const newKey = env.AES_ENCRYPTION_KEY ?? '';

const tryDecrypt = (value: string, key: string, initVec: string) => {
	try {
		return aes256Decrypt(value, key, initVec);
	} catch {
		return null;
	}
};

const tables = [
	{
		name: 'DepositTargets',
		model: DepositTarget,
		fields: [['password', 'passwordInitVec']],
	},
	{
		name: 'FtpTargets',
		model: FtpTarget,
		fields: [
			['password', 'passwordInitVec'],
			['privateKey', 'privateKeyInitVec'],
		],
	},
	{
		name: 'UnderlayIntegrations',
		model: UnderlayIntegration,
		fields: [['apiKey', 'apiKeyInitVec']],
	},
] as const;

const main = async () => {
	if (!/^[0-9a-f]{64}$/i.test(oldKey) || !/^[0-9a-f]{64}$/i.test(newKey)) {
		throw new Error(
			'OLD_AES_ENCRYPTION_KEY and AES_ENCRYPTION_KEY must each be 64 hex characters',
		);
	}
	if (oldKey.toLowerCase() === newKey.toLowerCase()) {
		throw new Error('AES_ENCRYPTION_KEY is still the old key');
	}

	const failures: string[] = [];
	await sequelize.transaction(async (transaction) => {
		for (const { name, model, fields } of tables) {
			// biome-ignore lint/performance/noAwaitInLoops: one table at a time, in one transaction
			const rows: any[] = await (model as any).findAll({ transaction });
			let rotated = 0;
			let current = 0;
			for (const row of rows) {
				const updates: Record<string, string> = {};
				for (const [field, ivField] of fields) {
					const value = row[field];
					const initVec = row[ivField];
					if (!value || !initVec) continue;
					const plaintext = tryDecrypt(value, oldKey, initVec);
					if (plaintext === null) {
						if (tryDecrypt(value, newKey, initVec) !== null) {
							current++;
						} else {
							failures.push(`${name} ${row.id} ${field}`);
						}
						continue;
					}
					const { encryptedText, initVec: newInitVec } = aes256Encrypt(plaintext, newKey);
					updates[field] = encryptedText;
					updates[ivField] = newInitVec;
					rotated++;
				}
				if (apply && Object.keys(updates).length) {
					// biome-ignore lint/performance/noAwaitInLoops: few rows
					await row.update(updates, { transaction, hooks: false });
				}
			}
			console.log(
				`${name}: ${rows.length} rows, ${rotated} values to rotate, ${current} already rotated`,
			);
		}
		if (failures.length) {
			console.log(`Readable with neither key:\n  ${failures.join('\n  ')}`);
			if (skipUnreadable) return;
			throw new Error('Some values could not be decrypted; nothing was written');
		}
	});
	console.log(apply ? 'Done: values re-encrypted.' : 'Report only: run with --apply to write.');
};

main()
	.then(() => process.exit(0))
	.catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
