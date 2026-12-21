import { View } from 'react-native';

import { ScopePreviewProps } from './StereoDirection.types';

// No camera on the web: a dark background stands in.
export default function ScopePreview(props: ScopePreviewProps) {
  return <View style={[{ backgroundColor: '#1a2016' }, props.style]} />;
}
