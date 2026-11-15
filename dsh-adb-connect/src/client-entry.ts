import { createAdbConnectClient } from './client.js';
import { IconLinkOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';

export const { inject, apply } = createAdbConnectClient(IconLinkOutlineRegular);
