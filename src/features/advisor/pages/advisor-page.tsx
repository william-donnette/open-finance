'use client';

import {ClearOutlined, SendOutlined, StopOutlined} from '@ant-design/icons';
import {useMetric} from '@core/hooks/useMetric';
import type {AdvisorStatusDto} from '@core/interfaces/api';
import {CHAT_MODES, type ChatMode} from '@core/interfaces/finance';
import ChatMessageBubble from '@features/advisor/components/chat-message-bubble';
import {useAdvisorChat} from '@features/advisor/hooks/useAdvisorChat';
import {useTranslate} from '@refinedev/core';
import {Alert, Button, Card, Empty, Input, Popconfirm, Segmented, Space, Spin, Tag, Typography} from 'antd';
import {usePathname, useRouter, useSearchParams} from 'next/navigation';
import {useEffect, useRef, useState, type FunctionComponent} from 'react';

const SUGGESTIONS: Record<ChatMode, ReadonlyArray<string>> = {
	conseiller: ['advisor.suggestions.situation', 'advisor.suggestions.idleCash', 'advisor.suggestions.goals', 'advisor.suggestions.budget'],
	objectifs: ['advisor.suggestions.retirement', 'advisor.suggestions.realEstate', 'advisor.suggestions.review'],
};

/** Assistant local (Ollama) : conseils à partir des chiffres calculés, ou aide à créer ses objectifs. */
const AdvisorPage: FunctionComponent = () => {
	const translate = useTranslate();
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const mode: ChatMode = searchParams.get('mode') === 'objectifs' ? 'objectifs' : 'conseiller';
	const status = useMetric<AdvisorStatusDto>('advisor/status');
	const chat = useAdvisorChat(mode);
	const [draft, setDraft] = useState('');
	const bottom = useRef<HTMLDivElement>(null);

	useEffect(() => bottom.current?.scrollIntoView({behavior: 'smooth'}), [chat.messages]);

	const submit = (text: string): void => {
		const message = text.trim();
		if (message && !chat.isStreaming) {
			setDraft('');
			void chat.send(message);
		}
	};

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Typography.Title level={3} className="!m-0">
					{translate('advisor.title')}
				</Typography.Title>
				<Space wrap>
					{status.data && (
						<Tag color={status.data.available ? 'success' : 'warning'}>
							{translate(status.data.available ? 'advisor.available' : 'advisor.unavailable', {model: status.data.model})}
						</Tag>
					)}
					<Segmented<ChatMode>
						value={mode}
						onChange={(value) => router.replace(`${pathname}?mode=${value}`)}
						options={CHAT_MODES.map((value) => ({value, label: translate(`advisor.modes.${value}`)}))}
					/>
					<Popconfirm title={translate('advisor.clearConfirm')} onConfirm={() => void chat.clear()} okText={translate('advisor.clear')} cancelText={translate('buttons.cancel')}>
						<Button icon={<ClearOutlined />} disabled={chat.isStreaming}>
							{translate('advisor.clear')}
						</Button>
					</Popconfirm>
				</Space>
			</div>
			{status.data && !status.data.available && <Alert type="warning" showIcon title={translate('advisor.unavailableHint', {model: status.data.model})} />}
			<Typography.Text type="secondary">{translate(`advisor.intro.${mode}`)}</Typography.Text>
			<Card size="small" styles={{body: {height: 'calc(100vh - 360px)', minHeight: 320, overflowY: 'auto'}}}>
				{chat.isLoadingHistory ? (
					<Spin />
				) : chat.messages.length === 0 ? (
					<Empty description={translate('advisor.empty')}>
						<Space wrap className="justify-center">
							{SUGGESTIONS[mode].map((key) => (
								<Button key={key} size="small" onClick={() => submit(translate(key))}>
									{translate(key)}
								</Button>
							))}
						</Space>
					</Empty>
				) : (
					<Space orientation="vertical" size="middle" className="w-full">
						{chat.messages.map((message, index) => (
							<ChatMessageBubble key={message.key} message={message} isPending={chat.isStreaming && index === chat.messages.length - 1} />
						))}
						<div ref={bottom} />
					</Space>
				)}
			</Card>
			<div className="flex gap-2">
				<Input.TextArea
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onPressEnter={(event) => {
						if (!event.shiftKey) {
							event.preventDefault();
							submit(draft);
						}
					}}
					autoSize={{minRows: 1, maxRows: 5}}
					maxLength={4000}
					placeholder={translate(`advisor.placeholder.${mode}`)}
					aria-label={translate('advisor.question')}
				/>
				{chat.isStreaming ? (
					<Button icon={<StopOutlined />} onClick={chat.stop}>
						{translate('advisor.stop')}
					</Button>
				) : (
					<Button type="primary" icon={<SendOutlined />} onClick={() => submit(draft)} disabled={!draft.trim()}>
						{translate('advisor.send')}
					</Button>
				)}
			</div>
			<Typography.Text type="secondary" className="text-xs">
				{translate('advisor.disclaimer')}
			</Typography.Text>
		</Space>
	);
};

export default AdvisorPage;
