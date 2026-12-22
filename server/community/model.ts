// Search: Postgres triggers maintain a searchVector column. See server/search2/searchTriggers.ts
import type { CreationOptional, InferAttributes, InferCreationAttributes } from 'sequelize';

import type {
	AnalyticsSettings,
	CommunityHeaderLink,
	CommunityHeroButton,
	CommunityNavigationEntry,
	SerializedModel,
} from 'types';

import {
	AllowNull,
	BelongsTo,
	Column,
	DataType,
	Default,
	DefaultScope,
	ForeignKey,
	HasMany,
	Is,
	IsLowercase,
	Length,
	Model,
	PrimaryKey,
	Table,
	Unique,
} from 'sequelize-typescript';

import { accessHashes } from 'server/utils/accessHashes';

import { CommunityTemplate } from '../communityTemplate/model';
import {
	Collection,
	DepositTarget,
	FtpTarget,
	Member,
	Page,
	Pub,
	ScopeSummary,
	SpamTag,
} from '../models';
import { Org } from '../org/model';

@DefaultScope(() => ({ attributes: { exclude: ['searchVector', ...accessHashes] } }))
@Table
// GIN index on searchVector is created in searchTriggers.ts
// after the column is added via ALTER TABLE.
export class Community extends Model<
	InferAttributes<Community, { omit: 'searchVector' }>,
	InferCreationAttributes<Community, { omit: 'searchVector' }>
> {
	public declare toJSON: <M extends Model>(this: M) => SerializedModel<M>;

	@Default(DataType.UUIDV4)
	@PrimaryKey
	@Column(DataType.UUID)
	declare id: CreationOptional<string>;

	@AllowNull(false)
	@IsLowercase
	@Length({ min: 1, max: 280 })
	@Is(/^[a-zA-Z0-9-]+$/)
	@Unique
	@Column(DataType.TEXT)
	declare subdomain: string;

	@Unique
	@Column(DataType.TEXT)
	declare domain: string | null;

	@AllowNull(false)
	@Column(DataType.TEXT)
	declare title: string;

	@Column(DataType.TEXT)
	declare citeAs: string | null;

	@Column(DataType.TEXT)
	declare publishAs: string | null;

	@Length({ min: 0, max: 280 })
	@Column(DataType.TEXT)
	declare description: string | null;

	@Column(DataType.TEXT)
	declare avatar: string | null;

	@Column(DataType.TEXT)
	declare favicon: string | null;

	// TODO: Make this `AllowNull(false)`. Communities always have a color.
	@Column(DataType.STRING)
	declare accentColorLight: string;

	// TODO: Make this `AllowNull(false)`. Communities always have a color.
	@Column(DataType.STRING)
	declare accentColorDark: string;

	@Column(DataType.BOOLEAN)
	declare hideCreatePubButton: boolean | null;

	@Column(DataType.TEXT)
	declare headerLogo: string | null;

	// TODO: Add validation for headerLinks
	@Column(DataType.JSONB)
	declare headerLinks: CommunityHeaderLink[] | null;

	@Default('dark')
	@Column(DataType.ENUM('light', 'dark', 'custom'))
	declare headerColorType: CreationOptional<'light' | 'dark' | 'custom' | null>;

	@Column(DataType.BOOLEAN)
	declare useHeaderTextAccent: boolean | null;

	@Column(DataType.BOOLEAN)
	declare hideHero: boolean | null;

	@Column(DataType.BOOLEAN)
	declare hideHeaderLogo: boolean | null;

	@Column(DataType.TEXT)
	declare heroLogo: string | null;

	@Column(DataType.TEXT)
	declare heroBackgroundImage: string | null;

	@Column(DataType.TEXT)
	declare heroBackgroundColor: string | null;

	@Column(DataType.TEXT)
	declare heroTextColor: string | null;

	@Column(DataType.BOOLEAN)
	declare useHeaderGradient: boolean | null;

	@Column(DataType.TEXT)
	declare heroImage: string | null;

	@Column(DataType.TEXT)
	declare heroTitle: string | null;

	@Column(DataType.TEXT)
	declare heroText: string | null;

	// TODO: Add validation for heroPrimaryButton
	@Column(DataType.JSONB)
	declare heroPrimaryButton: CommunityHeroButton | null;

	// TODO: Add validation for heroSecondaryButton
	@Column(DataType.JSONB)
	declare heroSecondaryButton: CommunityHeroButton | null;

	@Column(DataType.TEXT)
	declare heroAlign: string | null;

	// TODO: Add validation for navigation
	@Column(DataType.JSONB)
	declare navigation: CommunityNavigationEntry[] | null;

	@Column(DataType.BOOLEAN)
	declare hideNav: boolean | null;

	// TODO: Add validation for navLinks
	@Column(DataType.JSONB)
	declare navLinks: CommunityNavigationEntry[] | null;

	// TODO: Add validation for footerLinks
	@Column(DataType.JSONB)
	declare footerLinks: CommunityNavigationEntry[] | null;

	@Column(DataType.TEXT)
	declare footerLogoLink: string | null;

	@Column(DataType.TEXT)
	declare footerTitle: string | null;

	@Column(DataType.TEXT)
	declare footerImage: string | null;

	@Column(DataType.TEXT)
	declare website: string | null;

	@Column(DataType.TEXT)
	declare facebook: string | null;

	@Column(DataType.TEXT)
	declare twitter: string | null;

	@Column(DataType.TEXT)
	declare instagram: string | null;

	@Column(DataType.TEXT)
	declare mastodon: string | null;

	@Column(DataType.TEXT)
	declare linkedin: string | null;

	@Column(DataType.TEXT)
	declare bluesky: string | null;

	@Column(DataType.TEXT)
	declare github: string | null;

	@Column(DataType.TEXT)
	declare email: string | null;

	// null means both
	@Column(DataType.ENUM('header', 'footer'))
	declare socialLinksLocation: 'header' | 'footer' | null;

	// The journal's ISSNs, used in Crossref deposits and citations. An issue's own ISSNs (and
	// journal title) win, since a community can publish more than one journal.
	@Column(DataType.TEXT)
	declare electronicIssn: string | null;

	@Column(DataType.TEXT)
	declare printIssn: string | null;

	@Column(DataType.BOOLEAN)
	declare isFeatured: boolean | null;

	@Column(DataType.STRING)
	declare viewHash: string | null;

	@Column(DataType.STRING)
	declare editHash: string | null;

	@Default(false)
	@Column(DataType.BOOLEAN)
	declare premiumLicenseFlag: CreationOptional<boolean | null>;

	// TODO: Add validation for defaultPubCollections
	@Column(DataType.JSONB)
	declare defaultPubCollections: string[] | null;

	@Default(null)
	@Column(DataType.JSONB)
	declare analyticsSettings: CreationOptional<AnalyticsSettings | null>;

	@Column(DataType.UUID)
	declare spamTagId: string | null;

	/**
	 * Pre-computed tsvector for full-text search.
	 * Weights: A=title, B=description.
	 * Updated by Postgres trigger on Communities.
	 */
	@Column(DataType.TSVECTOR)
	declare searchVector: any | null;

	@Column(DataType.UUID)
	declare scopeSummaryId: string | null;

	/** The template this community was created from, if any (for provenance tracking) */
	@AllowNull
	@Column(DataType.UUID)
	declare templateId: string | null;

	/** The org that owns this community, if any. Its index (communities_org_id) is created by
	 *  the 2026_10_19_renameHubsToOrgs migration: an @Index here would make sync() index the
	 *  column before that migration adds it. */
	@AllowNull
	@ForeignKey(() => Org)
	@Column(DataType.UUID)
	declare orgId: string | null;

	/**
	 * CMS mode: the community is only visible to members;
	 * public visitors are shown a not-found page with a sign-in prompt.
	 */
	@Default(false)
	@AllowNull(false)
	@Column(DataType.BOOLEAN)
	declare cmsMode: CreationOptional<boolean>;

	/** External canonical home for this community's content, e.g. https://journal.example.org */
	@Column(DataType.TEXT)
	declare canonicalBaseUrl: string | null;

	/**
	 * Template for canonical pub URLs on the external site, with {slug} as the
	 * pub slug, e.g. https://journal.example.org/articles/{slug}. When unset,
	 * canonicalBaseUrl + /pub/{slug} is used.
	 */
	@Column(DataType.TEXT)
	declare canonicalPubUrlTemplate: string | null;

	@BelongsTo(() => CommunityTemplate, {
		as: 'template',
		foreignKey: 'templateId',
		onDelete: 'SET NULL',
	})
	declare template?: CommunityTemplate;

	@BelongsTo(() => Org, { as: 'org', foreignKey: 'orgId', onDelete: 'SET NULL' })
	declare org?: Org;

	@HasMany(() => Collection, {
		onDelete: 'CASCADE',
		as: 'collections',
		foreignKey: 'communityId',
	})
	declare collections?: Collection[];

	@HasMany(() => Pub, { onDelete: 'CASCADE', as: 'pubs', foreignKey: 'communityId' })
	declare pubs?: Pub[];

	@HasMany(() => Page, { onDelete: 'CASCADE', as: 'pages', foreignKey: 'communityId' })
	declare pages?: Page[];

	@HasMany(() => Member, { onDelete: 'CASCADE', as: 'members', foreignKey: 'communityId' })
	declare members?: Member[];

	@HasMany(() => DepositTarget, {
		onDelete: 'CASCADE',
		as: 'depositTargets',
		foreignKey: 'communityId',
	})
	declare depositTargets?: DepositTarget[];

	@HasMany(() => FtpTarget, {
		onDelete: 'CASCADE',
		as: 'ftpTargets',
		foreignKey: 'communityId',
	})
	declare ftpTargets?: FtpTarget[];

	@BelongsTo(() => ScopeSummary, {
		as: 'scopeSummary',
		foreignKey: 'scopeSummaryId',
		onDelete: 'SET NULL',
	})
	declare scopeSummary?: ScopeSummary;

	@BelongsTo(() => SpamTag, { as: 'spamTag', foreignKey: 'spamTagId' })
	declare spamTag?: SpamTag;

	declare accentTextColor: CreationOptional<string>;
}
