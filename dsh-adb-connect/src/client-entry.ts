import * as React from 'react';
import { createAdbConnectClient } from './client.js';
import PhoneIcon from './icons/phone.svg?react';

export const { inject, apply } = createAdbConnectClient(
  ({ size = 16, className }) =>
    React.createElement(PhoneIcon, {
      width: size,
      height: size,
      className,
      'aria-hidden': true,
    }),
);
