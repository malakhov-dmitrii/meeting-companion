#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>

static int targetSampleRate = 16000;
static int targetChannels = 1;
static long durationMs = 0;
static NSString *targetDeviceName = nil;

static NSString *argumentValue(int argc, const char *argv[], NSString *name) {
  for (int index = 1; index < argc - 1; index++) {
    if ([name isEqualToString:[NSString stringWithUTF8String:argv[index]]]) {
      return [NSString stringWithUTF8String:argv[index + 1]];
    }
  }
  return nil;
}

static float clampFloat(float value) {
  if (value > 1.0f) return 1.0f;
  if (value < -1.0f) return -1.0f;
  return value;
}

static int16_t linear16FromFloat(float sample) {
  sample = clampFloat(sample);
  return (int16_t)(sample < 0 ? sample * 32768.0f : sample * 32767.0f);
}

static float sampleAt(AudioBufferList *bufferList, const AudioStreamBasicDescription *format, size_t frame, UInt32 channel) {
  if (!bufferList || !format || format->mBitsPerChannel == 0) return 0.0f;

  const BOOL nonInterleaved = (format->mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;
  const UInt32 bytesPerSample = format->mBitsPerChannel / 8;
  if (bytesPerSample == 0) return 0.0f;

  const UInt32 bufferIndex = nonInterleaved ? channel : 0;
  if (bufferIndex >= bufferList->mNumberBuffers) return 0.0f;

  AudioBuffer buffer = bufferList->mBuffers[bufferIndex];
  if (!buffer.mData) return 0.0f;

  const UInt32 bytesPerFrame = nonInterleaved ? bytesPerSample : format->mBytesPerFrame;
  const UInt32 channelOffset = nonInterleaved ? 0 : channel * bytesPerSample;
  const size_t byteOffset = frame * bytesPerFrame + channelOffset;
  if (byteOffset + bytesPerSample > buffer.mDataByteSize) return 0.0f;

  uint8_t *base = (uint8_t *)buffer.mData + byteOffset;
  if ((format->mFormatFlags & kAudioFormatFlagIsFloat) != 0) {
    if (format->mBitsPerChannel == 32) return clampFloat(*(float *)base);
    if (format->mBitsPerChannel == 64) return clampFloat((float)*(double *)base);
    return 0.0f;
  }

  if (format->mBitsPerChannel == 16) {
    return (float)(*(int16_t *)base) / 32768.0f;
  }
  if (format->mBitsPerChannel == 32) {
    return (float)(*(int32_t *)base) / 2147483648.0f;
  }
  return 0.0f;
}

static AVCaptureDevice *selectedAudioDevice(NSString *name) {
  if (name.length > 0) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    for (AVCaptureDevice *device in [AVCaptureDevice devicesWithMediaType:AVMediaTypeAudio]) {
      if ([device.localizedName isEqualToString:name]) {
#pragma clang diagnostic pop
        return device;
      }
    }
#pragma clang diagnostic pop
    fprintf(stderr, "microphone device not found: %s; using default input\n", name.UTF8String);
  }
  return [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeAudio];
}

@interface MicrophoneOutput : NSObject <AVCaptureAudioDataOutputSampleBufferDelegate>
@property(nonatomic) BOOL didLogFormat;
@property(nonatomic) double inputFrameCursor;
@property(nonatomic) double nextOutputFrameAtSource;
@end

@implementation MicrophoneOutput

- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer fromConnection:(AVCaptureConnection *)connection {
  (void)output;
  (void)connection;

  if (!CMSampleBufferDataIsReady(sampleBuffer)) {
    return;
  }

  CMFormatDescriptionRef formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer);
  if (!formatDescription) {
    return;
  }

  const AudioStreamBasicDescription *format = CMAudioFormatDescriptionGetStreamBasicDescription(formatDescription);
  if (!format || format->mSampleRate <= 0) {
    return;
  }

  if (!self.didLogFormat) {
    self.didLogFormat = YES;
    BOOL isFloat = (format->mFormatFlags & kAudioFormatFlagIsFloat) != 0;
    fprintf(stderr, "microphone format sampleRate=%d channels=%u bits=%u float=%s\n",
            (int)format->mSampleRate,
            (unsigned int)format->mChannelsPerFrame,
            (unsigned int)format->mBitsPerChannel,
            isFloat ? "true" : "false");
  }

  size_t requiredSize = 0;
  CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
    sampleBuffer,
    &requiredSize,
    NULL,
    0,
    kCFAllocatorDefault,
    kCFAllocatorDefault,
    kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
    NULL
  );

  if (requiredSize == 0) {
    return;
  }

  AudioBufferList *bufferList = (AudioBufferList *)calloc(1, requiredSize);
  if (!bufferList) {
    return;
  }

  CMBlockBufferRef blockBuffer = NULL;
  OSStatus status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
    sampleBuffer,
    NULL,
    bufferList,
    requiredSize,
    kCFAllocatorDefault,
    kCFAllocatorDefault,
    kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
    &blockBuffer
  );

  if (status != noErr) {
    fprintf(stderr, "microphone buffer-list error %d\n", (int)status);
    free(bufferList);
    if (blockBuffer) CFRelease(blockBuffer);
    return;
  }

  size_t frameCount = CMSampleBufferGetNumSamples(sampleBuffer);
  if (frameCount == 0 && format->mBytesPerFrame > 0 && bufferList->mNumberBuffers > 0) {
    frameCount = bufferList->mBuffers[0].mDataByteSize / format->mBytesPerFrame;
  }

  const UInt32 channelCount = format->mChannelsPerFrame > 0 ? format->mChannelsPerFrame : 1;
  const double sourceStep = format->mSampleRate / (double)targetSampleRate;
  NSMutableData *outputData = [NSMutableData data];

  for (size_t frame = 0; frame < frameCount; frame++) {
    const double absoluteFrame = self.inputFrameCursor + (double)frame;
    while (self.nextOutputFrameAtSource <= absoluteFrame) {
      float mono = 0.0f;
      for (UInt32 channel = 0; channel < channelCount; channel++) {
        mono += sampleAt(bufferList, format, frame, channel);
      }
      mono /= (float)channelCount;
      int16_t sample = linear16FromFloat(mono);
      [outputData appendBytes:&sample length:sizeof(sample)];
      self.nextOutputFrameAtSource += sourceStep;
    }
  }

  self.inputFrameCursor += (double)frameCount;
  if (outputData.length > 0) {
    fwrite(outputData.bytes, 1, outputData.length, stdout);
    fflush(stdout);
  }

  free(bufferList);
  if (blockBuffer) CFRelease(blockBuffer);
}

@end

int meeting_companion_run_microphone_capture(int argc, const char *argv[]) {
  @autoreleasepool {
    NSString *sampleRateArg = argumentValue(argc, argv, @"--sample-rate");
    NSString *channelsArg = argumentValue(argc, argv, @"--channels");
    NSString *durationArg = argumentValue(argc, argv, @"--duration-ms");
    targetDeviceName = argumentValue(argc, argv, @"--device");

    if (sampleRateArg) targetSampleRate = sampleRateArg.intValue;
    if (channelsArg) targetChannels = channelsArg.intValue;
    if (durationArg) durationMs = durationArg.longLongValue;

    if (targetChannels != 1) {
      fprintf(stderr, "microphone capture only supports mono output\n");
      return 2;
    }

    AVAuthorizationStatus auth = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if (auth == AVAuthorizationStatusNotDetermined) {
      __block BOOL granted = NO;
      dispatch_semaphore_t permissionSemaphore = dispatch_semaphore_create(0);
      [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL allowed) {
        granted = allowed;
        dispatch_semaphore_signal(permissionSemaphore);
      }];
      dispatch_semaphore_wait(permissionSemaphore, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(60 * NSEC_PER_SEC)));
      auth = granted ? AVAuthorizationStatusAuthorized : AVAuthorizationStatusDenied;
    }
    if (auth != AVAuthorizationStatusAuthorized) {
      fprintf(stderr, "microphone permission unavailable; grant Meeting Companion in System Settings > Privacy & Security > Microphone, then restart the app.\n");
      return 7;
    }

    AVCaptureDevice *device = selectedAudioDevice(targetDeviceName);
    if (!device) {
      fprintf(stderr, "microphone device unavailable\n");
      return 3;
    }

    NSError *inputError = nil;
    AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:device error:&inputError];
    if (!input || inputError) {
      fprintf(stderr, "microphone input error: %s\n", inputError.localizedDescription.UTF8String ?: "unknown");
      return 4;
    }

    AVCaptureAudioDataOutput *output = [[AVCaptureAudioDataOutput alloc] init];
    MicrophoneOutput *delegate = [[MicrophoneOutput alloc] init];
    [output setSampleBufferDelegate:delegate queue:dispatch_queue_create("meeting-companion.microphone", DISPATCH_QUEUE_SERIAL)];

    AVCaptureSession *session = [[AVCaptureSession alloc] init];
    if (![session canAddInput:input] || ![session canAddOutput:output]) {
      fprintf(stderr, "microphone session cannot attach input/output\n");
      return 5;
    }
    [session addInput:input];
    [session addOutput:output];
    [session startRunning];

    if (!session.isRunning) {
      fprintf(stderr, "microphone session failed to start\n");
      return 6;
    }

    if (durationMs > 0) {
      usleep((useconds_t)(durationMs * 1000));
    } else {
      [[NSRunLoop currentRunLoop] run];
    }

    [session stopRunning];
    (void)delegate;
    return 0;
  }
}

#ifndef MEETING_COMPANION_EMBEDDED_CAPTURE
int main(int argc, const char *argv[]) {
  return meeting_companion_run_microphone_capture(argc, argv);
}
#endif
