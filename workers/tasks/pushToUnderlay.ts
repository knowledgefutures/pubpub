import type { DocJson } from 'types';

import { env } from 'server/env';
import { fetchFacetsForScopeIds } from 'server/facets';
import {
	Collection,
	CollectionPub,
	Community,
	Doc,
	Export,
	ExternalPublication,
	includeUserModel,
	Page,
	Pub,
	PubAttribution,
	PubEdge,
	Release,
} from 'server/models';
import { fetchPublicUrl } from 'server/utils/publicFetch';
import { assetsClient } from 'server/utils/s3';
import { expect } from 'utils/assert';
import { getAssetUrlFromResizedUrl } from 'utils/images';
import { licenseDetailsByKind } from 'utils/licenses';

import { formatUnderlayError, UnderlayClient } from '../../server/underlay/client';
import { hashBytes } from '../../server/underlay/hash';
import { buildIncrementalPush, computeFacetsSignature } from '../../server/underlay/incremental';
import { renderLayoutBlocks } from '../../server/underlay/layoutHtml';
import {
	type AssetCacheContext,
	type AssetWarning,
	type CollectionInput,
	type CommunityInput,
	type Json,
	layoutAssetUrls,
	mapPubRecords,
	type PageInput,
	type PubInput,
	type UnderlayFile,
} from '../../server/underlay/mapping';
import {
	getCachedAssetHashes,
	saveCachedAssetHashes,
} from '../../server/underlayAssetCache/queries';
import {
	getUnderlayIntegrationWithKey,
	recordPushResult,
} from '../../server/underlayIntegration/queries';
import {
	applyPushCache,
	getPushCacheEntries,
	upsertPushCacheEntries,
} from '../../server/underlayPushEntry/queries';
import { beginPushLog, finishPushLog } from '../../server/underlayPushLog/queries';
import { getReleaseHtml } from './communityExport';

type PushToUnderlayInput = {
	communityId: string;
	workerTaskId?: string;
};

const ASSET_LIMITS = { maxBytes: 250 * 1024 * 1024, timeoutMs: 30_000 };

const RENDER_FACET_NAMES = [
	'CitationStyle',
	'License',
	'NodeLabels',
	'PubEdgeDisplay',
	'PubHeaderTheme',
] as const;

/**
 * Push a community's content to its configured Underlay collection.
 *
 * We push RELEASES (immutable frozen Doc snapshots), never the live Firebase draft, so the mapping
 * is deterministic and re-pushes with no changes are a no-op (guarded by a manifest signature).
 *
 * Pubs are hydrated cheaply first (no ProseMirror docs); the expensive doc load + HTML render +
 * asset fetch happens only for pubs whose content changed since the last push (see the push cache in
 * server/underlay/incremental.ts). Unchanged pubs contribute their cached hashes to the manifest.
 */
export const pushToUnderlayTask = async (input: PushToUnderlayInput) => {
	const { communityId } = input;
	const community = expect(await Community.findByPk(communityId));

	const withKey = await getUnderlayIntegrationWithKey(communityId);
	if (!withKey?.apiKey) {
		throw new Error('Underlay integration has no API key configured.');
	}
	const { integration, apiKey } = withKey;
	if (!integration.underlayOrg || !integration.underlayCollection) {
		throw new Error('Underlay integration is missing an org or collection.');
	}

	const client = new UnderlayClient({
		apiKey,
		owner: integration.underlayOrg,
		slug: integration.underlayCollection,
		baseUrl: env.UNDERLAY_API_BASE_URL ?? undefined,
		appId: 'pubpub',
		actorId: `pubpub:community:${communityId}`,
	});

	// Push-history entry. The manual path pre-creates a `running` log at enqueue time and this adopts
	// it; the scheduled path has none yet, so beginPushLog creates one. Finalized in every branch.
	const pushLog = await beginPushLog(communityId, input.workerTaskId ?? null);
	const logId = pushLog?.id ?? null;

	try {
		console.info(
			`[underlay] Starting push for community ${community.subdomain} (${communityId}) → ${integration.underlayOrg}/${integration.underlayCollection}`,
		);

		// Verify the connection BEFORE any expensive mapping/rendering, so a bad API key, wrong
		// base URL, or inaccessible org fails fast with a specific reason in the logs.
		const check = await client.verifyConnection();
		for (const step of check.steps) {
			console.info(
				`[underlay] connection check — ${step.name}: ${step.ok ? 'ok' : 'FAILED'} (${step.message})`,
			);
		}
		if (!check.ok) {
			throw new Error(`Underlay connection check failed: ${check.message}`);
		}

		const collections = await Collection.findAll({ where: { communityId } });
		const pages = await Page.findAll({ where: { communityId } });

		// Release → docId and pub → releaseIds, so docs can be fetched lazily by pub.
		const docIdByReleaseId = new Map<string, string>();
		const releaseIdsByPubId = new Map<string, string[]>();
		const attributionsByPubId = new Map<string, unknown[]>();
		// pubId → the pub's fully-resolved facet cascade, retained for the lazy render below. Plain
		// values, not model instances: a few small objects per pub.
		const resolvedFacetsByPubId = new Map<string, unknown>();
		const pubInputs: PubInput[] = [];
		const pubUpdatedAt: Record<string, Date> = {};
		const pubFacetsSignature: Record<string, string> = {};

		// Lazy doc loading: fetch a pub's release docs once, on first render of that pub.
		const docByReleaseId = new Map<string, DocJson>();
		const docsLoadedForPub = new Set<string>();
		const ensureDocsForPub = async (pubId: string): Promise<void> => {
			if (docsLoadedForPub.has(pubId)) {
				return;
			}
			docsLoadedForPub.add(pubId);
			const releaseIds = releaseIdsByPubId.get(pubId) ?? [];
			const docIds = releaseIds
				.map((rid) => docIdByReleaseId.get(rid))
				.filter((d): d is string => Boolean(d));
			if (docIds.length === 0) {
				return;
			}
			const docs = await Doc.findAll({ where: { id: docIds } });
			const contentByDocId = new Map(docs.map((d) => [d.id, d.content]));
			for (const rid of releaseIds) {
				const docId = docIdByReleaseId.get(rid);
				const content = docId ? contentByDocId.get(docId) : undefined;
				if (content) {
					docByReleaseId.set(rid, content);
				}
			}
		};

		const communityInput: CommunityInput = {
			id: community.id,
			subdomain: community.subdomain,
			title: community.title,
			description: community.description,
			issn: community.electronicIssn ?? community.printIssn,
			publishAs: community.publishAs,
			citeAs: community.citeAs,
			// Canonical identity + branding (images localized to files downstream; layout toggles excluded).
			avatar: community.avatar,
			favicon: community.favicon,
			headerLogo: community.headerLogo,
			heroLogo: community.heroLogo,
			heroImage: community.heroImage,
			heroBackgroundImage: community.heroBackgroundImage,
			accentColorLight: community.accentColorLight,
			accentColorDark: community.accentColorDark,
			heroBackgroundColor: community.heroBackgroundColor,
			heroTitle: community.heroTitle,
			heroText: community.heroText,
			website: community.website,
			facebook: community.facebook,
			twitter: community.twitter,
			instagram: community.instagram,
			mastodon: community.mastodon,
			linkedin: community.linkedin,
			bluesky: community.bluesky,
			github: community.github,
			email: community.email,
		};

		// A layout block that fails to render is exported as a bare marker; say so in the push log.
		const layoutWarnings: AssetWarning[] = [];
		const warnLayoutBlock = (where: string, blockId: string, error: unknown) => {
			const reason = `Layout block ${blockId} of ${where} could not be rendered: ${
				error instanceof Error ? error.message : String(error)
			}`;
			console.warn(`[underlay] ${reason}`);
			layoutWarnings.push({ reason });
		};

		const collectionInputs: CollectionInput[] = collections.map((c) => ({
			id: c.id,
			title: c.title,
			slug: c.slug,
			kind: c.kind,
			doi: c.doi,
			isPublic: c.isPublic,
			avatar: c.avatar,
			metadata: (c.metadata as Record<string, unknown> | null) ?? null,
			createdAt: c.createdAt,
			layoutBlocks: renderLayoutBlocks(c.layout?.blocks, (block, error) =>
				warnLayoutBlock(`collection ${c.slug}`, block.id, error),
			),
		}));

		const pageInputs: PageInput[] = pages.map((p) => ({
			id: p.id,
			title: p.title,
			slug: p.slug,
			description: p.description,
			avatar: p.avatar,
			isPublic: p.isPublic,
			createdAt: p.createdAt,
			updatedAt: p.updatedAt,
			// Private pages are not exported, so don't spend time rendering them.
			blocks: p.isPublic
				? renderLayoutBlocks(p.layout, (block, error) =>
						warnLayoutBlock(`page "${p.slug}"`, block.id, error),
					)
				: [],
		}));

		// Map collectionId → kind so a pub's scholarly `kind` can be derived from its memberships
		// without hydrating each collection on the pub. Best-effort (see deriveKind below).
		const collectionKindById = new Map(collections.map((c) => [c.id, c.kind]));
		const deriveKind = (pub: Pub): string | undefined => {
			const kinds = (pub.collectionPubs ?? []).map((cp) =>
				collectionKindById.get(cp.collectionId),
			);
			if (kinds.includes('book')) {
				return 'BookChapter';
			}
			if (kinds.includes('conference')) {
				return 'ConferenceProceeding';
			}
			if (kinds.includes('issue') || kinds.includes('tag')) {
				return 'JournalArticle';
			}
			return undefined;
		};

		// Hydrate in chunks. A community's pubs are loaded as Sequelize model instances, which cost
		// several times what the plain PubInput we derive from them does; loading all of them at once
		// put peak memory in proportion to the community. Chunking keeps only CHUNK pubs' instances
		// live at a time — the derived plain objects are all we retain.
		const PUB_HYDRATION_CHUNK = 250;
		const pubIdRows = (await Pub.findAll({
			where: { communityId },
			attributes: ['id'],
			order: [['createdAt', 'ASC']],
			raw: true,
		})) as unknown as { id: string }[];
		const orderedPubIds = pubIdRows.map((row) => row.id);

		const toPubInput = (pub: Pub): PubInput => {
			// License comes from the already-resolved facet cascade (no extra query); enrich the raw
			// kind with the SPDX id + canonical URI via the shared license table.
			const pubFacets = resolvedFacetsByPubId.get(pub.id) as
				| { License?: { value?: { kind?: string } } }
				| undefined;
			const licenseKind = pubFacets?.License?.value?.kind;
			const licenseDetails = licenseKind
				? (
						licenseDetailsByKind as Record<
							string,
							{ spdxIdentifier?: string; link?: string }
						>
					)[licenseKind]
				: undefined;
			return {
				id: pub.id,
				slug: pub.slug,
				title: pub.title,
				htmlTitle: pub.htmlTitle,
				description: pub.description,
				htmlDescription: pub.htmlDescription,
				avatar: pub.avatar,
				metadata: (pub.metadata as Record<string, Json> | null) ?? null,
				labels: pub.labels ?? null,
				doi: pub.doi,
				kind: deriveKind(pub),
				license: licenseKind ?? null,
				licenseSpdx: licenseDetails?.spdxIdentifier ?? null,
				licenseUri: licenseDetails?.link ?? null,
				createdAt: pub.createdAt,
				customPublishedAt: pub.customPublishedAt,
				attributions: (pub.attributions ?? []).map((a) => ({
					id: a.id,
					userId: a.userId,
					name: a.name,
					avatar: a.avatar,
					title: a.title,
					affiliation: a.affiliation,
					orcid: a.orcid,
					isAuthor: a.isAuthor,
					order: a.order,
					roles: a.roles ?? null,
					user: a.user
						? {
								id: a.user.id,
								fullName: a.user.fullName,
								orcid: a.user.orcid,
								avatar: a.user.avatar,
								slug: a.user.slug,
								title: a.user.title,
							}
						: null,
				})),
				collectionPubs: (pub.collectionPubs ?? []).map((cp) => ({
					collectionId: cp.collectionId,
					rank: cp.rank,
				})),
				releases: (pub.releases ?? []).map((r) => ({
					id: r.id,
					historyKey: r.historyKey,
					createdAt: r.createdAt,
					docId: r.docId,
				})),
				outboundEdges: (pub.outboundEdges ?? []).map((e) => ({
					id: e.id,
					relationType: e.relationType,
					pubIsParent: e.pubIsParent,
					targetPubId: e.targetPubId,
					externalPublication: e.externalPublication
						? {
								title: e.externalPublication.title,
								url: e.externalPublication.url,
								doi: e.externalPublication.doi,
							}
						: null,
				})),
				downloads: (pub.downloads ?? []).map((d) => ({
					type: d?.type ?? null,
					url: d?.url ?? null,
					createdAt: d?.createdAt ?? null,
				})),
				exports: (pub.exports ?? [])
					.filter((e) => e.url)
					.map((e) => ({
						format: e.format,
						url: e.url as string,
						historyKey: e.historyKey,
					})),
			};
		};

		for (let i = 0; i < orderedPubIds.length; i += PUB_HYDRATION_CHUNK) {
			const chunkIds = orderedPubIds.slice(i, i + PUB_HYDRATION_CHUNK);

			// `separate: true` on every hasMany. Without it Sequelize emits ONE query joining
			// attributions × collectionPubs × exports × outboundEdges, whose row count is the product
			// of those four per pub — each row repeating the pub's full payload (description,
			// htmlDescription, metadata, …). On a large community with long author lists and several
			// export formats that product is enormous, and materializing it is what exhausted the
			// worker heap. Separate queries make the cost additive instead of multiplicative.
			// biome-ignore lint/performance/noAwaitInLoops: chunks are sequential to bound memory
			const chunkPubs = await Pub.findAll({
				where: { id: chunkIds },
				include: [
					{
						model: Release,
						as: 'releases',
						separate: true,
						order: [['historyKey', 'ASC']],
					},
					{
						model: PubAttribution,
						as: 'attributions',
						separate: true,
						include: [includeUserModel({ as: 'user' })],
					},
					{ model: CollectionPub, as: 'collectionPubs', separate: true },
					{ model: Export, as: 'exports', separate: true },
					{
						model: PubEdge,
						as: 'outboundEdges',
						separate: true,
						include: [{ model: ExternalPublication, as: 'externalPublication' }],
					},
				],
			});

			// Facet change signal. `fetchFacetsForScopeIds({ pub })` resolves the full
			// community→collection→pub cascade, so this is the exact resolved facet stack that feeds
			// getReleaseHtml. Hashing that value gives cascade-correct invalidation for free: a
			// community facet edit changes every pub's resolved value; a collection edit changes only
			// that collection's pubs; a pub edit changes only that pub. It's value-based, so a no-op
			// facet edit that doesn't change the effective value won't force a needless re-render.
			const chunkFacets = await fetchFacetsForScopeIds({ pub: chunkIds }, [
				...RENDER_FACET_NAMES,
			]);

			// Preserve the global createdAt ordering: `where: { id: [...] }` does not guarantee it.
			const byId = new Map(chunkPubs.map((pub) => [pub.id, pub]));
			for (const pubId of chunkIds) {
				const pub = byId.get(pubId);
				if (!pub) {
					continue;
				}
				resolvedFacetsByPubId.set(pubId, chunkFacets.pub[pubId]);
				pubUpdatedAt[pubId] = pub.updatedAt;
				attributionsByPubId.set(
					pubId,
					(pub.attributions ?? []).map((a) => a.toJSON()),
				);
				const releaseIds: string[] = [];
				for (const release of pub.releases ?? []) {
					releaseIds.push(release.id);
					if (release.docId) {
						docIdByReleaseId.set(release.id, release.docId);
					}
				}
				releaseIdsByPubId.set(pubId, releaseIds);
				const pubInput = toPubInput(pub);
				pubInputs.push(pubInput);
				// The Pub record also carries `collectionIds` and a `kind` derived from those
				// collections. Adding a pub to a collection, removing it, or changing a collection's
				// kind writes CollectionPub/Collection rows without bumping the pub's updatedAt, so
				// they are folded into the same signature as the facets. Otherwise a cache hit would
				// keep re-emitting the old memberships. Ranks are left out: collection order lives on
				// the Collection record, which is recomputed every push.
				pubFacetsSignature[pubId] = computeFacetsSignature({
					facets: chunkFacets.pub[pubId] ?? null,
					collectionIds: (pubInput.collectionPubs ?? [])
						.map((cp) => cp.collectionId)
						.sort(),
					kind: pubInput.kind ?? null,
				});
			}
		}

		const renderReleaseHtml = async ({
			pub,
			release,
		}: {
			pub: PubInput;
			release: { id: string };
		}): Promise<string | null> => {
			await ensureDocsForPub(pub.id);
			const doc = docByReleaseId.get(release.id);
			if (!doc) {
				// Doc content unavailable (docId is non-nullable, so this indicates GC/corruption).
				// Return null so the mapping skips this release with a warning rather than
				// publishing an empty article into the canonical store.
				return null;
			}
			// The legacy renderer's facet/metadata types are broad; cast at this boundary only.
			const pubFacets = resolvedFacetsByPubId.get(pub.id) as any;
			const metadata = {
				attributions: attributionsByPubId.get(pub.id) ?? [],
				licenseKind: pubFacets?.License?.value?.kind,
			} as any;
			return getReleaseHtml(pubFacets, doc, metadata);
		};

		const exportUrls = new Set(
			pubInputs.flatMap((pub) => (pub.exports ?? []).map((e) => e.url)),
		);

		const fetchAsset = async (url: string): Promise<Buffer> => {
			const normalized = getAssetUrlFromResizedUrl(url);
			// Percent-encode spaces / unsafe chars — asset filenames can contain literal spaces
			// (e.g. "Cavanagh Fig 2-123.png"), and a raw space yields a 400/404. WHATWG URL parsing
			// encodes the path/query; fall back to a manual space-encode if the URL won't parse.
			let encoded: string;
			try {
				encoded = new URL(normalized).href;
			} catch {
				encoded = normalized.replace(/ /g, '%20');
			}
			let response = await fetchPublicUrl(encoded, ASSET_LIMITS);
			// Legacy assets.pubpub.org objects (notably older .epub/.pdf exports) were uploaded
			// without a public-read ACL, so an anonymous GET 403s. Retry with a presigned GET
			// (authenticated — works regardless of ACL). Bytes, and thus the content hash, are
			// identical either way, so this doesn't affect determinism or the emitted references.
			// Only for files listed in the exports table.
			if ((response.status === 403 || response.status === 401) && exportUrls.has(url)) {
				try {
					const parsed = new URL(normalized);
					if (parsed.hostname === 'assets.pubpub.org') {
						const key = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
						const signedUrl = await assetsClient.getPresignedUrl(key, 3600);
						response = await fetchPublicUrl(signedUrl, ASSET_LIMITS);
					}
				} catch {
					// Fall through to the not-ok check below with the original 403 response.
				}
			}
			if (!response.ok) {
				throw new Error(`Failed to download asset ${encoded}: ${response.status}`);
			}
			return Buffer.from(await response.arrayBuffer());
		};

		const options = {
			includeReleaseHtml: integration.includeReleaseHtml,
			includeAssets: integration.includeAssets,
			exportFormats: integration.exportFormats ?? [],
		};

		// Assets that failed to download are skipped (non-fatal); collect structured warnings so the
		// admin sees them (in the push history + logs) instead of the push silently omitting content
		// — or, worse, the whole push failing. Deduped by pub + URL.
		const assetWarnings = new Map<string, AssetWarning>();
		const collectAssetWarning = (warning: AssetWarning) =>
			assetWarnings.set(`${warning.pubId ?? 'community'}|${warning.assetUrl}`, warning);
		for (const warning of layoutWarnings) {
			assetWarnings.set(`layout|${warning.reason}`, warning);
		}

		// Map ONE pub → records + the files those records reference (renders on demand).
		const mapPub = async (pub: PubInput) => {
			const filesByHash = new Map<string, UnderlayFile>();
			const addFile = (bytes: Buffer, contentType: string, fileName?: string): string => {
				const hash = hashBytes(bytes);
				if (!filesByHash.has(hash)) {
					filesByHash.set(hash, { hash, contentType, fileName, bytes });
				}
				return hash;
			};
			const records = await mapPubRecords(pub, {
				community: communityInput,
				options,
				addFile,
				renderReleaseHtml,
				fetchAsset,
				onAssetWarning: collectAssetWarning,
			});
			return { records, files: [...filesByHash.values()] };
		};

		// Immutable-asset cache: the community/collection/author branding images are recomputed on every
		// push (scope records are never cached per-pub), so without this they'd be re-downloaded each
		// time. `assets.pubpub.org` URLs are content-addressed and permanent, so a url→hash mapping is
		// safe to reuse forever. Preload the known hashes for this push's scope image URLs in one query;
		// the localizer then references them without downloading (bytes are fetched lazily only if the
		// Underlay server actually needs them). Newly-fetched URLs are persisted after a successful commit.
		const scopeImageUrls = new Set<string>();
		const addScopeUrl = (url?: string | null) => {
			if (url && url.startsWith('https://assets.pubpub.org/')) {
				scopeImageUrls.add(url);
			}
		};
		addScopeUrl(communityInput.avatar);
		addScopeUrl(communityInput.favicon);
		addScopeUrl(communityInput.headerLogo);
		addScopeUrl(communityInput.heroLogo);
		addScopeUrl(communityInput.heroImage);
		addScopeUrl(communityInput.heroBackgroundImage);
		for (const collection of collectionInputs) {
			addScopeUrl(collection.avatar);
			for (const url of layoutAssetUrls(collection.layoutBlocks)) {
				addScopeUrl(url);
			}
		}
		for (const page of pageInputs) {
			addScopeUrl(page.avatar);
			for (const url of layoutAssetUrls(page.blocks)) {
				addScopeUrl(url);
			}
		}
		for (const pub of pubInputs) {
			for (const attribution of pub.attributions ?? []) {
				addScopeUrl(attribution.avatar);
			}
		}
		const preloaded = await getCachedAssetHashes([...scopeImageUrls]);
		const assetCache: AssetCacheContext = {
			preloaded,
			learned: new Map(),
			byHash: new Map(),
		};
		// Seed the reverse map so a cached scope file the server GC'd can be re-fetched by hash even if
		// this push never re-localized its URL.
		for (const [url, asset] of preloaded) {
			assetCache.byHash.set(asset.hash, {
				url,
				fileName: asset.fileName,
				mimeType: asset.mimeType,
			});
		}

		// Version metadata pushed to Underlay (produces a patch version when it changes). Folded into
		// the no-op signature below so a readme-only edit isn't skipped as "no changes".
		const pushMetadata = integration.readme ? { readme: integration.readme } : undefined;
		// Sent as a patch, so metadata set in Underlay itself (description, license, …) survives. A
		// cleared readme is sent as null; the client only sends fields that differ from the head.
		const metadataPatch = { readme: integration.readme || null };

		// The collection must exist before any file can be uploaded into it, and the streaming
		// uploader below runs during mapping — so this moves ahead of the build (it used to sit just
		// before the push). Creating it early is harmless: it was going to be created either way,
		// and a push that fails afterwards just leaves an empty collection with no versions.
		await client.ensureCollection();

		let uploadedFileCount = 0;
		let checkpointedPubs = 0;
		const cacheEntries = await getPushCacheEntries(integration.id);
		const incremental = await buildIncrementalPush({
			community: communityInput,
			collections: collectionInputs,
			pages: pageInputs,
			pubs: pubInputs,
			pubUpdatedAt,
			pubFacetsSignature,
			options,
			metadata: pushMetadata,
			cacheEntries,
			mapPub,
			fetchAsset,
			onAssetWarning: collectAssetWarning,
			assetCache,
			// Stream each pub's files up as it is mapped rather than holding every release's HTML
			// and every PDF/EPUB export in memory until commit. Peak file memory becomes one pub's
			// worth, regardless of how large the community is.
			uploadFile: (file) => {
				uploadedFileCount += 1;
				return client.putFile(file);
			},
			// Checkpoint progress so a push that dies partway (worker timeout, restart, crash) is
			// resumable: the pubs already mapped and uploaded come back as cache hits next attempt
			// instead of being re-rendered and re-uploaded from scratch.
			flushCacheEntries: async (entries) => {
				await upsertPushCacheEntries(integration.id, entries);
				checkpointedPubs += entries.length;
				console.info(
					`[underlay] Checkpointed ${checkpointedPubs} pub(s); ${uploadedFileCount} file(s) uploaded so far.`,
				);
			},
		});

		// Client-side no-op guard: identical content since the last push → skip entirely.
		if (
			integration.lastManifestHash &&
			integration.lastManifestHash === incremental.signature
		) {
			await recordPushResult(communityId, {
				status: 'noop',
				manifestHash: incremental.signature,
			});
			if (logId) {
				await finishPushLog(logId, {
					status: 'noop',
					message: 'No changes since last push',
				});
			}
			return {
				status: 'noop' as const,
				reason: 'No changes since last push',
				stats: incremental.stats,
			};
		}

		console.info(
			`[underlay] Mapped ${incremental.stats.totalPubs} pub(s): ${incremental.stats.cacheHits} cache hit(s), ${incremental.stats.cacheMisses} re-mapped, ${uploadedFileCount} file(s) streamed. Diffing against Underlay…`,
		);

		const result = await client.push(
			incremental.payload,
			`PubPub sync for ${community.subdomain}`,
			metadataPatch,
		);

		const warnings: AssetWarning[] = [...assetWarnings.values()];
		if (warnings.length > 0) {
			// Log a sample, not the whole set: a large community can skip tens of thousands of
			// assets, and joining them all produced a single multi-megabyte log line.
			const LOGGED = 50;
			const shown = warnings.slice(0, LOGGED);
			const more = warnings.length - shown.length;
			console.warn(
				`[underlay] Push completed with ${warnings.length} skipped asset(s):\n${shown
					.map((w) => `  - ${w.assetUrl} (pub ${w.pubId}): ${w.reason}`)
					.join('\n')}${more > 0 ? `\n  … and ${more} more` : ''}`,
			);
		}

		if (result.status === 'committed') {
			console.info(
				`[underlay] Committed version ${result.semver} (${result.recordCount} records, ${result.fileCount} files).`,
			);
			await recordPushResult(communityId, {
				status: 'success',
				semver: result.semver,
				manifestHash: incremental.signature,
				warning:
					warnings.length > 0
						? `Completed with ${warnings.length} skipped asset(s).`
						: null,
			});
			if (logId) {
				await finishPushLog(logId, {
					status: 'success',
					semver: result.semver,
					recordCount: result.recordCount,
					fileCount: result.fileCount,
					message: result.changes
						? `Pushed version ${result.semver}: ${result.changes.added} added, ${result.changes.updated} updated, ${result.changes.removed} removed`
						: `Pushed version ${result.semver}`,
					warnings,
				});
			}
		} else {
			await recordPushResult(communityId, {
				status: 'noop',
				manifestHash: incremental.signature,
			});
			if (logId) {
				await finishPushLog(logId, { status: 'noop', message: result.reason, warnings });
			}
		}
		// Persist the cache only once Underlay holds exactly this content: after a commit, or when
		// the head already matched (a noop) — which is also when stale cache entries self-heal.
		await applyPushCache(integration.id, incremental.cacheUpserts, incremental.presentPubIds);
		// Record any newly-fetched immutable asset URLs so future pushes skip the download.
		if (assetCache.learned.size > 0) {
			await saveCachedAssetHashes(
				[...assetCache.learned].map(([url, asset]) => ({
					url,
					hash: asset.hash,
					mimeType: asset.mimeType,
					fileName: asset.fileName,
				})),
			);
		}
		return { ...result, stats: incremental.stats, warnings };
	} catch (error) {
		const detail = formatUnderlayError(error);
		console.error(`[underlay] Push failed for community ${communityId}: ${detail}`);
		await recordPushResult(communityId, {
			status: 'error',
			error: detail,
		});
		if (logId) {
			await finishPushLog(logId, { status: 'error', error: detail });
		}
		throw error;
	}
};
