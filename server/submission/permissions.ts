import { Collection, Submission, SubmissionWorkflow } from 'server/models';
import { assertRequestCanUseCommunity } from 'server/requestLimits';
import { getScope } from 'server/utils/queryHelpers';
import * as types from 'types';
import { expect } from 'utils/assert';

const pubManagerCanChangeStatus = (
	oldStatus: types.SubmissionStatus,
	newStatus: types.SubmissionStatus,
) => {
	return (
		(types.submitterStatuses as readonly string[]).includes(newStatus) &&
		(types.initialStatuses as readonly string[]).includes(oldStatus)
	);
};

const collectionManagerCanChangeStatus = (
	oldStatus: types.SubmissionStatus,
	newStatus: types.SubmissionStatus,
) => {
	return (
		(types.managerStatuses as readonly string[]).includes(newStatus) &&
		!(types.initialStatuses as readonly string[]).includes(oldStatus)
	);
};

type CanCreateOptions = {
	submissionWorkflowId: string;
	userId: string;
};

export const canCreateSubmission = async ({ userId, submissionWorkflowId }: CanCreateOptions) => {
	const workflow = await SubmissionWorkflow.findOne({
		where: { id: submissionWorkflowId },
		include: [{ model: Collection, as: 'collection' }],
	});
	if (!userId || !workflow?.enabled) {
		return false;
	}
	await assertRequestCanUseCommunity(userId, expect(workflow.collection).communityId);
	return true;
};

type CanDeleteOptions = {
	id: string;
	userId: string;
};

export const canDeleteSubmission = async ({ userId, id }: CanDeleteOptions) => {
	const {
		pubId,
		submissionWorkflow: { collection },
	} = expect(
		await Submission.findOne({
			where: { id },
			include: [
				{
					model: SubmissionWorkflow,
					as: 'submissionWorkflow',
					include: [{ model: Collection, as: 'collection' }],
				},
			],
		}),
	) as Submission & { submissionWorkflow: types.DefinitelyHas<SubmissionWorkflow, 'collection'> };
	const [
		{
			activePermissions: { canManage: canManagePub },
		},
		{
			activePermissions: { canManage: canManageCollection },
		},
	] = await Promise.all([
		getScope({ loginId: userId, pubId }),
		getScope({ loginId: userId, collectionId: collection.id }),
	]);
	return canManagePub || canManageCollection;
};

type CanUpdateOptions = {
	id: string;
	userId: string;
	status?: types.SubmissionStatus;
};

export const canUpdateSubmission = async ({ userId, status, id }: CanUpdateOptions) => {
	const {
		status: oldStatus,
		pubId,
		submissionWorkflow: { collection },
	} = expect(
		await Submission.findOne({
			where: { id },
			include: [
				{
					model: SubmissionWorkflow,
					as: 'submissionWorkflow',
					include: [{ model: Collection, as: 'collection' }],
				},
			],
		}),
	) as Submission & { submissionWorkflow: types.DefinitelyHas<SubmissionWorkflow, 'collection'> };

	const [
		{
			activePermissions: { canManage: canManagePub },
		},
		{
			activePermissions: { canManage: canManageCollection },
		},
	] = await Promise.all([
		getScope({ loginId: userId, pubId }),
		getScope({ loginId: userId, collectionId: collection.id }),
	]);

	if (status && oldStatus !== status) {
		const canChangeStatusAsSubmitter =
			canManagePub && pubManagerCanChangeStatus(oldStatus, status);
		const canChangeStatusAsManager =
			canManageCollection && collectionManagerCanChangeStatus(oldStatus, status);
		return canChangeStatusAsManager || canChangeStatusAsSubmitter;
	}
	return canManagePub;
};
