#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreMedia/CoreMedia.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

static int targetSampleRate = 16000;
static int targetChannels = 1;
static long durationMs = 0;

static NSString *argumentValue(int argc, const char *argv[], NSString *name) {
  for (int index = 1; index < argc - 1; index++) {
    if ([name isEqualToString:[NSString stringWithUTF8String:argv[index]]]) {
      return [NSString stringWithUTF8String:argv[index + 1]];
    }
  }
  return nil;
}

@interface CaptureOutput : NSObject <SCStreamOutput, SCStreamDelegate>
@property(nonatomic) BOOL didLogFormat;
@end

@implementation CaptureOutput

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer ofType:(SCStreamOutputType)type {
  if (type != SCStreamOutputTypeAudio || !CMSampleBufferDataIsReady(sampleBuffer)) {
    return;
  }

  CMFormatDescriptionRef formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer);
  if (!formatDescription) {
    return;
  }

  const AudioStreamBasicDescription *format = CMAudioFormatDescriptionGetStreamBasicDescription(formatDescription);
  if (!format) {
    return;
  }

  if (!self.didLogFormat) {
    self.didLogFormat = YES;
    BOOL isFloat = (format->mFormatFlags & kAudioFormatFlagIsFloat) != 0;
    fprintf(stderr, "system-audio format sampleRate=%d channels=%u bits=%u float=%s\n",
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
    fprintf(stderr, "system-audio buffer-list error %d\n", (int)status);
    free(bufferList);
    if (blockBuffer) CFRelease(blockBuffer);
    return;
  }

  [self writeLinear16FromBufferList:bufferList format:format];

  free(bufferList);
  if (blockBuffer) CFRelease(blockBuffer);
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
  fprintf(stderr, "system-audio stream stopped: %s\n", error.localizedDescription.UTF8String);
  exit(1);
}

- (void)writeLinear16FromBufferList:(AudioBufferList *)bufferList format:(const AudioStreamBasicDescription *)format {
  if (bufferList->mNumberBuffers < 1 || !bufferList->mBuffers[0].mData) {
    return;
  }

  AudioBuffer buffer = bufferList->mBuffers[0];
  size_t byteCount = buffer.mDataByteSize;
  NSMutableData *output = [NSMutableData data];

  if ((format->mFormatFlags & kAudioFormatFlagIsFloat) != 0) {
    size_t sampleCount = byteCount / sizeof(float);
    float *samples = (float *)buffer.mData;
    output.length = sampleCount * sizeof(int16_t);
    int16_t *outSamples = (int16_t *)output.mutableBytes;
    for (size_t index = 0; index < sampleCount; index++) {
      float sample = samples[index];
      if (sample > 1.0f) sample = 1.0f;
      if (sample < -1.0f) sample = -1.0f;
      outSamples[index] = (int16_t)(sample < 0 ? sample * 32768.0f : sample * 32767.0f);
    }
  } else if (format->mBitsPerChannel == 16) {
    output.length = byteCount;
    memcpy(output.mutableBytes, buffer.mData, byteCount);
  } else {
    fprintf(stderr, "system-audio unsupported bits-per-channel %u\n", (unsigned int)format->mBitsPerChannel);
    return;
  }

  if (output.length > 0) {
    fwrite(output.bytes, 1, output.length, stdout);
    fflush(stdout);
  }
}

@end

int meeting_companion_run_system_audio_capture(int argc, const char *argv[]) {
  @autoreleasepool {
    NSString *sampleRateArg = argumentValue(argc, argv, @"--sample-rate");
    NSString *channelsArg = argumentValue(argc, argv, @"--channels");
    NSString *durationArg = argumentValue(argc, argv, @"--duration-ms");

    if (sampleRateArg) targetSampleRate = sampleRateArg.intValue;
    if (channelsArg) targetChannels = channelsArg.intValue;
    if (durationArg) durationMs = durationArg.longLongValue;

    if (targetChannels != 1) {
      fprintf(stderr, "system-audio only supports mono output\n");
      return 2;
    }

    if (@available(macOS 13.0, *)) {
      dispatch_semaphore_t contentSemaphore = dispatch_semaphore_create(0);
      __block SCShareableContent *shareableContent = nil;
      __block NSError *contentError = nil;

      [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *error) {
        shareableContent = content;
        contentError = error;
        dispatch_semaphore_signal(contentSemaphore);
      }];

      dispatch_semaphore_wait(contentSemaphore, DISPATCH_TIME_FOREVER);
      if (contentError || shareableContent.displays.count == 0) {
        if (contentError) {
          fprintf(stderr, "system-audio screen recording permission unavailable; grant Meeting Companion in System Settings > Privacy & Security > Screen & System Audio Recording, then restart the app.\n");
        }
        fprintf(stderr, "system-audio shareable content error: %s\n", contentError.localizedDescription.UTF8String ?: "no display");
        return 3;
      }

      SCDisplay *display = shareableContent.displays.firstObject;
      SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:display excludingWindows:@[]];
      SCStreamConfiguration *configuration = [[SCStreamConfiguration alloc] init];
      configuration.width = 2;
      configuration.height = 2;
      configuration.minimumFrameInterval = CMTimeMake(1, 1);
      configuration.queueDepth = 3;
      configuration.capturesAudio = YES;
      configuration.sampleRate = targetSampleRate;
      configuration.channelCount = targetChannels;
      configuration.excludesCurrentProcessAudio = NO;

      CaptureOutput *output = [[CaptureOutput alloc] init];
      SCStream *stream = [[SCStream alloc] initWithFilter:filter configuration:configuration delegate:output];
      NSError *outputError = nil;
      BOOL added = [stream addStreamOutput:output type:SCStreamOutputTypeAudio sampleHandlerQueue:dispatch_queue_create("meeting-companion.system-audio", DISPATCH_QUEUE_SERIAL) error:&outputError];
      if (!added || outputError) {
        fprintf(stderr, "system-audio add output error: %s\n", outputError.localizedDescription.UTF8String ?: "unknown");
        return 4;
      }

      dispatch_semaphore_t startSemaphore = dispatch_semaphore_create(0);
      __block NSError *startError = nil;
      [stream startCaptureWithCompletionHandler:^(NSError *error) {
        startError = error;
        dispatch_semaphore_signal(startSemaphore);
      }];
      dispatch_semaphore_wait(startSemaphore, DISPATCH_TIME_FOREVER);
      if (startError) {
        fprintf(stderr, "system-audio screen recording permission unavailable; grant Meeting Companion in System Settings > Privacy & Security > Screen & System Audio Recording, then restart the app.\n");
        fprintf(stderr, "system-audio start error: %s\n", startError.localizedDescription.UTF8String);
        return 5;
      }

      if (durationMs > 0) {
        usleep((useconds_t)(durationMs * 1000));
        dispatch_semaphore_t stopSemaphore = dispatch_semaphore_create(0);
        [stream stopCaptureWithCompletionHandler:^(__unused NSError *error) {
          dispatch_semaphore_signal(stopSemaphore);
        }];
        dispatch_semaphore_wait(stopSemaphore, DISPATCH_TIME_FOREVER);
      } else {
        [[NSRunLoop currentRunLoop] run];
      }

      (void)stream;
      (void)output;
      return 0;
    } else {
      fprintf(stderr, "system-audio requires macOS 13 or later\n");
      return 6;
    }
  }
}

#ifndef MEETING_COMPANION_EMBEDDED_CAPTURE
int main(int argc, const char *argv[]) {
  return meeting_companion_run_system_audio_capture(argc, argv);
}
#endif
