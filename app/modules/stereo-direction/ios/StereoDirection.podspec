Pod::Spec.new do |s|
  s.name           = 'StereoDirection'
  s.version        = '1.0.0'
  s.summary        = 'Stereo microphone direction finder (ixoskopio)'
  s.description    = 'Measures left/right level and time difference from the iPhone built-in stereo microphones.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.frameworks     = 'AVFoundation', 'Accelerate', 'CoreMotion', 'SoundAnalysis', 'Vision', 'ARKit', 'SceneKit', 'CoreHaptics', 'AudioToolbox'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,c,m,mm,swift,hpp,cpp}"
end
