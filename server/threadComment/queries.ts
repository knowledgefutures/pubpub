import type * as types from 'types';

import { Commenter, includeUserModel, ThreadComment } from 'server/models';
import { assertDocRenders } from 'server/utils/assertDocRenders';
import { expect } from 'utils/assert';

import { createCommenter } from '../commenter/queries';

const findThreadCommentWithUser = async (id: string) => {
	const threadComment = expect(
		await ThreadComment.findOne({
			where: { id },
			include: [includeUserModel({ as: 'author' }), { model: Commenter, as: 'commenter' }],
			useMaster: true,
		}),
	);
	return threadComment as types.DefinitelyHas<ThreadComment, 'author' | 'commenter'>;
};

export type CreateThreadWithCommentOptions = {
	text: string;
	content: types.DocJson;
	userId: null | string;
	commenterName: null | string;
};

export type CreateThreadCommentOptions = {
	text: string;
	content: types.DocJson;
	threadId: string;
	commenterName?: null | string;
	userId?: null | string;
};

export const createThreadComment = async (options: CreateThreadCommentOptions) => {
	const { text, content, userId, commenterName, threadId } = options;
	assertDocRenders(content);

	const newCommenter =
		!userId && commenterName && (await createCommenter({ name: commenterName }));
	const userIdOrCommenterId = newCommenter ? { commenterId: newCommenter.id } : { userId };

	const threadComment = await ThreadComment.create({
		text,
		content,
		threadId,
		...userIdOrCommenterId,
	});

	return findThreadCommentWithUser(threadComment.id);
};

export const updateThreadComment = async (inputValues, updatePermissions) => {
	// Filter to only allow certain fields to be updated
	const filteredValues: { [key: string]: any } = {};
	Object.keys(inputValues).forEach((key) => {
		if (updatePermissions.includes(key)) {
			filteredValues[key] = inputValues[key];
		}
	});
	assertDocRenders(filteredValues.content);
	return ThreadComment.update(filteredValues, {
		where: { id: inputValues.threadCommentId, threadId: inputValues.threadId },
	}).then(() => {
		return {
			...filteredValues,
			id: inputValues.threadCommentId,
		};
	});
};
