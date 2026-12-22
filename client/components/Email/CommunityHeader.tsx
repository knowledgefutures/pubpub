import type { Community } from 'types';

import React from 'react';

import styled from 'styled-components';

import { formatDate } from 'utils/dates';
import { getResizedUrl } from 'utils/images';
import { isColor } from 'utils/isColor';

import { Section } from './Section';
import { BaseTableStyle } from './shared';
import { truncateTitle } from './truncateTitle';

type Props = {
	date: Date;
	title: string;
	community: Community;
};

const TableStyle = styled(BaseTableStyle)`
	width: 100%;
	table-layout: fixed;
	whitespace: nowrap;
`;

const H1Style = styled.h1`
	font-weight: 400;
	font-size: 20px;
	line-height: 28px;
`;

const SpanStyle = styled.span`
	font-weight: 400;
	font-size: 12px;
	font-style: italic;
	line-height: 17px;
`;

const CommunityTitleCellStyle = styled.td`
	width: 75%;
	font-weight: 800;
	font-size: 24px;
	line-height: 40px;
	vertical-align: text-top;
	text-align: right;
`;

const EmailTitleCellStyle = styled.td`
	width: 25%;
`;

export const CommunityHeader = (props: Props) => {
	const { hideHeaderLogo, headerLogo, headerColorType, title, ...colors } = props.community;
	const accentColorDark = isColor(colors.accentColorDark) ? colors.accentColorDark : 'black';
	const accentColorLight = isColor(colors.accentColorLight) ? colors.accentColorLight : 'white';
	const logo = hideHeaderLogo ? '' : getResizedUrl(headerLogo, 'inside', undefined, 50);
	const showCommunityTitle = hideHeaderLogo || !logo;

	const backgroundColor = isColor(colors.heroBackgroundColor)
		? colors.heroBackgroundColor
		: headerColorType === 'light'
			? accentColorLight
			: accentColorDark;
	const headerColor = isColor(colors.heroTextColor)
		? colors.heroTextColor
		: headerColorType === 'light'
			? accentColorDark
			: accentColorLight;

	return (
		<Section color={headerColor} backgroundColor={backgroundColor} logo={logo} alignment="left">
			<TableStyle>
				<EmailTitleCellStyle>
					<H1Style>{props.title}</H1Style>
					<SpanStyle>{formatDate(props.date)}</SpanStyle>
				</EmailTitleCellStyle>
				{showCommunityTitle && (
					<CommunityTitleCellStyle>{truncateTitle(title)}</CommunityTitleCellStyle>
				)}
			</TableStyle>
		</Section>
	);
};
