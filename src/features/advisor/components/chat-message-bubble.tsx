import {RobotOutlined, ToolOutlined, UserOutlined} from '@ant-design/icons';
import type {ChatMessage} from '@features/advisor/hooks/useAdvisorChat';
import {useTranslate} from '@refinedev/core';
import {Alert, Avatar, Space, Spin, Tag, Typography} from 'antd';
import type {FunctionComponent} from 'react';

interface ChatMessageBubbleProps {
	message: ChatMessage;
	isPending: boolean;
}

/** Bulle de conversation ; la réponse de l'assistant liste les données consultées (outils). */
const ChatMessageBubble: FunctionComponent<ChatMessageBubbleProps> = ({message, isPending}) => {
	const translate = useTranslate();
	const isUser = message.role === 'user';
	return (
		<div className={`flex gap-2 ${isUser ? 'flex-row-reverse' : ''}`}>
			<Avatar icon={isUser ? <UserOutlined /> : <RobotOutlined />} className="shrink-0" />
			<div className={`max-w-[80%] rounded-lg px-3 py-2 ${isUser ? 'bg-blue-50' : 'bg-gray-50'}`}>
				{message.tools.length > 0 && (
					<Space size={[4, 4]} wrap className="mb-1">
						{[...new Set(message.tools)].map((tool) => (
							<Tag key={tool} icon={<ToolOutlined />} className="text-xs">
								{translate(`advisor.tools.${tool}`, tool)}
							</Tag>
						))}
					</Space>
				)}
				{message.content ? (
					<Typography.Paragraph className="!mb-0 whitespace-pre-wrap">{message.content}</Typography.Paragraph>
				) : (
					isPending && !message.error && <Spin size="small" />
				)}
				{message.error && <Alert type="error" showIcon title={message.error} className="mt-1" />}
			</div>
		</div>
	);
};

export default ChatMessageBubble;
