import type {NotificationProvider} from '@refinedev/core';
import {App} from 'antd';

/**
 * Provider de notifications Refine compatible Ant Design 6 : utilise `title` au lieu de `message`
 * (évite l'avertissement de dépréciation de `@refinedev/antd`).
 */
export const useAntd6NotificationProvider = (): NotificationProvider => {
	const {notification} = App.useApp();

	return {
		open: ({key, message, description, type}) => {
			if (type === 'progress') {
				notification.open({key, title: message, description, duration: 0});
				return;
			}
			const kind = type === 'error' ? 'error' : 'success';
			notification[kind]({key, title: message, description});
		},
		close: (key) => {
			notification.destroy(key);
		},
	};
};
