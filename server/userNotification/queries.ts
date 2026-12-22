import type * as types from 'types';

import { literal, Op } from 'sequelize';

import { fetchAssociationsForActivityItems } from 'server/activityItem/fetch';
import { fetchFacetsForScopeIds } from 'server/facets';
import {
	ActivityItem,
	UserNotification,
	type UserNotificationPreferences,
	UserSubscription,
} from 'server/models';
import { getSessionCommunityId } from 'server/requestLimits';
import { sequelize } from 'server/sequelize';
import {
	getOrCreateUserNotificationPreferences,
	updateUserNotificationPreferences,
} from 'server/userNotificationPreferences/queries';

type FetchOptions = {
	userId: string;
	offset?: number;
	limit?: number;
	now?: Date;
};

type CreateOptions = Pick<
	types.UserNotification,
	'activityItemId' | 'userSubscriptionId' | 'userId'
>;

type MarkReadOptions = {
	userNotificationIds: string[];
	userId: string;
	isRead: boolean;
	manuallySetIsRead: boolean;
};

type DeleteOptions = {
	userId: string;
	userNotificationIds: string[];
};

/** On a community's host, a person has only the notifications about that community. */
const getNotificationsInReach = async (userId: string) => {
	const communityId = await getSessionCommunityId(userId);
	if (communityId === undefined) {
		return {};
	}
	const activityItemIds = communityId
		? literal(
				`(SELECT id FROM "ActivityItems" WHERE "communityId" = ${sequelize.escape(communityId)})`,
			)
		: [];
	return { activityItemId: { [Op.in]: activityItemIds } };
};

export const getNotificationReadStates = async (userId: string) =>
	UserNotification.findAll({
		where: { userId, ...(await getNotificationsInReach(userId)) },
		attributes: ['id', 'isRead'],
	});

const getLatestNotificationDateToShow = async (
	preferences: types.UserNotificationPreferences | UserNotificationPreferences,
	now: Date,
) => {
	const { userId, notificationCadence, lastReceivedNotificationsAt } = preferences;

	const updateLastReceived = async () => {
		await updateUserNotificationPreferences({
			userId,
			preferences: { lastReceivedNotificationsAt: now },
		});
	};

	if (notificationCadence && lastReceivedNotificationsAt) {
		const nowTimestamp = now.valueOf();
		const notificationCadenceMs = 1000 * 60 * notificationCadence;
		const lastReceivedNotificationsTimestamp = new Date(lastReceivedNotificationsAt).valueOf();
		const timeElapsedSinceReceiving = nowTimestamp - lastReceivedNotificationsTimestamp;
		const isTimeToUpdate = timeElapsedSinceReceiving >= notificationCadenceMs;
		if (isTimeToUpdate) {
			await updateLastReceived();
			return null;
		}
		return lastReceivedNotificationsAt;
	}

	await updateLastReceived();
	return null;
};

export const fetchUserNotifications = async (
	options: FetchOptions,
): Promise<types.UserNotificationsFetchResult> => {
	const { userId, offset = 0, limit = 50, now = new Date() } = options;
	const notificationPreferences = await getOrCreateUserNotificationPreferences(userId);
	const latestDateToShow = await getLatestNotificationDateToShow(notificationPreferences, now);
	const sharedWhere = {
		userId,
		...(await getNotificationsInReach(userId)),
		...(latestDateToShow && { createdAt: { [Op.lte]: latestDateToShow } }),
	};

	const allNotifications = (await UserNotification.findAll({
		where: sharedWhere,
		include: [{ model: ActivityItem, as: 'activityItem' }],
		order: [
			['isRead', 'ASC'], // unread first
			['createdAt', 'DESC'],
		],
		limit,
		offset,
	})) as types.UserNotificationWithActivityItemModel[];

	const allPubIds = allNotifications
		.map((n) => n.activityItem.pubId)
		.filter((n): n is string => !!n);

	const notificationActivityItems = allNotifications.map(
		(notification) => notification.activityItem,
	);

	const [subscriptions, associations, facets] = await Promise.all([
		UserSubscription.findAll({
			where: {
				userId,
				id: { [Op.in]: [...new Set(allNotifications.map((n) => n.userSubscriptionId))] },
			},
		}),
		fetchAssociationsForActivityItems(notificationActivityItems as types.ActivityItem[]),
		fetchFacetsForScopeIds({ pub: allPubIds }, ['PubHeaderTheme']),
	]);

	return {
		notifications: allNotifications.map((n) =>
			n.toJSON(),
		) as types.UserNotificationWithActivityItem[],
		associations,
		subscriptions,
		facets,
		notificationPreferences,
	};
};

export const createUserNotification = async (options: CreateOptions) => {
	const { activityItemId, userId, userSubscriptionId } = options;
	return UserNotification.create({ activityItemId, userId, userSubscriptionId });
};

export const markUserNotificationsRead = async (options: MarkReadOptions) => {
	const { isRead, userId, userNotificationIds, manuallySetIsRead } = options;
	const [updatedCount] = await UserNotification.update(
		{ isRead, manuallySetIsRead },
		{
			where: {
				userId,
				id: { [Op.in]: userNotificationIds },
				...(await getNotificationsInReach(userId)),
			},
		},
	);
	return updatedCount;
};

export const deleteUserNotifications = async (options: DeleteOptions) => {
	const { userId, userNotificationIds } = options;
	const destroyedCount = await UserNotification.destroy({
		where: {
			userId,
			id: { [Op.in]: userNotificationIds },
			...(await getNotificationsInReach(userId)),
		},
	});
	return destroyedCount;
};
