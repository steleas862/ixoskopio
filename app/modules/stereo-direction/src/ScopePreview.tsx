import { requireNativeView } from 'expo';
import * as React from 'react';

import { ScopePreviewProps } from './StereoDirection.types';

const NativeView: React.ComponentType<ScopePreviewProps> = requireNativeView('StereoDirection');

/** Back camera, from the same capture session as the microphones. */
export default function ScopePreview(props: ScopePreviewProps) {
  return <NativeView {...props} />;
}
