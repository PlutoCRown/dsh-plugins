import { createAdbConnectClient } from './client.js';
import { IconLinkOutline16 } from '@deepseek-ai/dsh-client-ui-primitives';

export const { inject, apply } = createAdbConnectClient(IconLinkOutline16);
