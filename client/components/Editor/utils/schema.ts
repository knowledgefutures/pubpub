import { Schema } from 'prosemirror-model';

import {
	amendNodeSpecWithSuggestedEdits,
	marks as suggestedEditMarks,
} from 'components/Editor/plugins/suggestedEdits/schema';
import { defaultMarks, defaultNodes } from 'components/Editor/schemas';
import { mapObject } from 'utils/objects';

import { withCleanOutput } from './outputSpec';

export const buildSchema = (customNodes = {}, customMarks = {}) => {
	const schemaNodes = mapObject(
		{
			...defaultNodes,
			...customNodes,
		},
		(nodeSpec, nodeKey) =>
			nodeSpec && withCleanOutput(amendNodeSpecWithSuggestedEdits(nodeKey, nodeSpec)),
	);

	const schemaMarks = mapObject(
		{
			...defaultMarks,
			...customMarks,
			...suggestedEditMarks,
		},
		(markSpec) => markSpec && withCleanOutput(markSpec),
	);

	/* Filter out undefined (e.g. overwritten) nodes and marks */
	Object.keys(schemaNodes).forEach((nodeKey) => {
		if (!schemaNodes[nodeKey]) {
			delete schemaNodes[nodeKey];
		}
	});
	Object.keys(schemaMarks).forEach((markKey) => {
		if (!schemaMarks[markKey]) {
			delete schemaMarks[markKey];
		}
	});

	return new Schema({
		nodes: schemaNodes,
		marks: schemaMarks,
		topNode: 'doc',
	});
};

export const editorSchema = buildSchema();
