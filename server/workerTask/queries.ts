import { WorkerTask } from 'server/models';
import { sleep } from 'utils/promises';

export const getWorkerTask = ({ workerTaskId }) => {
	return WorkerTask.findOne({
		where: {
			id: workerTaskId,
		},
		attributes: ['id', 'type', 'isProcessing', 'error', 'output', 'input', 'userId'],
	});
};

export const updateWorkerTask = ({ id, body }: { id: string; body: any }) => {
	return WorkerTask.update(body, {
		where: {
			id,
		},
	});
};

export const createWorkerTask = ({
	type,
	input,
	priority,
	userId,
}: {
	type: string;
	input: any;
	priority: number;
	userId?: string | null;
}) => WorkerTask.create({ isProcessing: true, type, input, priority, userId: userId ?? null });

/** Waits for a task to finish and returns its output. */
export const waitForWorkerTask = async (id: string, timeoutMs = 6 * 60 * 1000) => {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		// biome-ignore lint/performance/noAwaitInLoops: polling
		await sleep(1000);
		const task = await WorkerTask.findByPk(id, {
			attributes: ['isProcessing', 'error', 'output'],
			useMaster: true,
		});
		if (task && !task.isProcessing) {
			if (task.error) {
				throw new Error('Worker task failed');
			}
			return task.output;
		}
	}
	throw new Error('Worker task timed out');
};
