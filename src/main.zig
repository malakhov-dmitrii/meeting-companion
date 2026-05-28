const std = @import("std");
const build_options = @import("build_options");
const runner = @import("runner");
const zero_native = @import("zero-native");

extern fn meeting_companion_request_microphone_permission() bool;
extern fn meeting_companion_request_screen_capture_permission() bool;
extern fn meeting_companion_run_system_audio_capture(argc: c_int, argv: [*]const [*:0]const u8) c_int;
extern fn meeting_companion_run_microphone_capture(argc: c_int, argv: [*]const [*:0]const u8) c_int;

pub const panic = std.debug.FullPanic(zero_native.debug.capturePanic);

const TrayCallback = *const fn (context: ?*anyopaque, item_id: u32) callconv(.c) void;

extern fn meeting_companion_tray_create(
    icon_path: [*]const u8,
    icon_path_len: usize,
    tooltip: [*]const u8,
    tooltip_len: usize,
    callback: TrayCallback,
    context: ?*anyopaque,
) void;
extern fn meeting_companion_tray_set_title(title: [*]const u8, title_len: usize) void;
extern fn meeting_companion_tray_update_menu(
    item_ids: [*]const u32,
    labels: [*]const [*]const u8,
    label_lens: [*]const usize,
    separators: [*]const c_int,
    enabled_flags: [*]const c_int,
    count: usize,
) void;
extern fn meeting_companion_tray_remove() void;

const app_permissions = [_][]const u8{zero_native.security.permission_window};
const app_origins = [_][]const u8{ "zero://app", "zero://inline", "http://127.0.0.1:5173" };
const live_session_id = "meeting-live-active";
const empty_segments_json = "{\"segments\":[]}\n";
const default_audio_device = "mic-system";
const default_transcript_language = "ru";
const macos_status_tray = std.mem.eql(u8, build_options.platform, "macos");
const tray_tooltip = "Meeting Companion";
const max_tray_items: usize = 32;
const tray_item_open: zero_native.TrayItemId = 1;
const tray_item_recording_controls: zero_native.TrayItemId = 2;
const tray_item_copy_transcript: zero_native.TrayItemId = 3;

const tray_menu_items = [_]zero_native.TrayMenuItem{
    .{ .id = tray_item_open, .label = "Open" },
    .{ .separator = true },
    .{ .id = tray_item_recording_controls, .label = "Start" },
    .{ .id = tray_item_copy_transcript, .label = "Copy" },
};

fn meetingMainWindowOptions() zero_native.WindowOptions {
    return .{
        .label = "main",
        .title = "Meeting Companion",
        .default_frame = zero_native.geometry.RectF.init(0, 0, 270, 340),
        .resizable = false,
        .restore_state = false,
    };
}

const command_policies = [_]zero_native.bridge.CommandPolicy{
    .{ .name = "meeting.start", .origins = &app_origins },
    .{ .name = "meeting.stop", .origins = &app_origins },
    .{ .name = "meeting.status", .origins = &app_origins },
    .{ .name = "meeting.audio.inputs", .origins = &app_origins },
    .{ .name = "meeting.transcript.poll", .origins = &app_origins },
    .{ .name = "meeting.assistant.ask", .origins = &app_origins },
    .{ .name = "meeting.notes.generate", .origins = &app_origins },
    .{ .name = "meeting.save", .origins = &app_origins },
    .{ .name = "meeting.permissions.open", .origins = &app_origins },
    .{ .name = "meeting.recordings.open", .origins = &app_origins },
    .{ .name = "meeting.deepgram.status", .origins = &app_origins },
    .{ .name = "meeting.deepgram.save", .origins = &app_origins },
};

const builtin_policies = [_]zero_native.bridge.CommandPolicy{
    .{ .name = "zero-native.window.list", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.window.create", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.window.focus", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.window.close", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.create", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.list", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.setFrame", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.navigate", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.setZoom", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.setLayer", .permissions = &app_permissions, .origins = &app_origins },
    .{ .name = "zero-native.webview.close", .permissions = &app_permissions, .origins = &app_origins },
};

const App = struct {
    env_map: *std.process.Environ.Map,
    io: std.Io,
    session_active: bool = false,
    poll_count: u32 = 0,
    audio_device: [96]u8 = undefined,
    audio_device_len: usize = 0,
    transcript_language: [16]u8 = undefined,
    transcript_language_len: usize = 0,
    session_created: bool = false,
    recording_started_ms: ?i64 = null,
    current_session_id: [64]u8 = undefined,
    current_session_id_len: usize = 0,
    last_artifact_path: [std.fs.max_path_bytes]u8 = undefined,
    last_artifact_path_len: usize = 0,
    runtime: ?*zero_native.Runtime = null,
    live_child: ?std.process.Child = null,
    handlers: [12]zero_native.bridge.Handler = undefined,
    resource_root: [std.fs.max_path_bytes]u8 = undefined,
    resource_root_len: usize = 0,
    tray_icon_path: [std.fs.max_path_bytes]u8 = undefined,
    tray_icon_path_len: usize = 0,
    session_dir: [std.fs.max_path_bytes]u8 = undefined,
    session_dir_len: usize = 0,
    public_session_dir: [std.fs.max_path_bytes]u8 = undefined,
    public_session_dir_len: usize = 0,
    live_events_path: [std.fs.max_path_bytes]u8 = undefined,
    live_events_path_len: usize = 0,
    live_snapshot_path: [std.fs.max_path_bytes]u8 = undefined,
    live_snapshot_path_len: usize = 0,
    native_tray_installed: bool = false,
    last_tray_elapsed_second: ?u64 = null,

    fn configurePaths(self: *@This()) !void {
        var candidate_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const root = packagedResourceRoot(self.io, &candidate_buffer) catch build_options.app_root;
        try self.setResourceRoot(root);
        try self.setTrayIconPath();

        var session_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const session_dir = if (self.env_map.get("HOME")) |home|
            try std.fmt.bufPrint(&session_buffer, "{s}/Library/Application Support/Meeting Companion/sessions", .{home})
        else
            build_options.app_root ++ "/.local/sessions";
        try self.setSessionDir(session_dir);

        var public_session_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const public_session_dir = if (self.env_map.get("HOME")) |home|
            try std.fmt.bufPrint(&public_session_buffer, "{s}/Documents/Meeting Companion", .{home})
        else
            build_options.app_root ++ "/.local/public-sessions";
        try self.setPublicSessionDir(public_session_dir);
    }

    fn setResourceRoot(self: *@This(), root: []const u8) !void {
        if (root.len > self.resource_root.len) return error.NameTooLong;
        @memcpy(self.resource_root[0..root.len], root);
        self.resource_root_len = root.len;
    }

    fn setTrayIconPath(self: *@This()) !void {
        var packaged_icon_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const packaged_icon = try self.resourcePath("assets/tray-icon.png", &packaged_icon_buffer);
        const packaged_icon_exists = exists: {
            std.Io.Dir.accessAbsolute(self.io, packaged_icon, .{}) catch break :exists false;
            break :exists true;
        };
        const icon_path = if (packaged_icon_exists)
            packaged_icon
        else
            try self.resourcePath("assets/tray-icon.png", &self.tray_icon_path);
        if (icon_path.ptr != self.tray_icon_path[0..].ptr) {
            @memcpy(self.tray_icon_path[0..icon_path.len], icon_path);
        }
        self.tray_icon_path_len = icon_path.len;
    }

    fn setSessionDir(self: *@This(), directory: []const u8) !void {
        if (directory.len > self.session_dir.len) return error.NameTooLong;
        @memcpy(self.session_dir[0..directory.len], directory);
        self.session_dir_len = directory.len;
        self.live_events_path_len = (try std.fmt.bufPrint(&self.live_events_path, "{s}/{s}.jsonl", .{ directory, live_session_id })).len;
        self.live_snapshot_path_len = (try std.fmt.bufPrint(&self.live_snapshot_path, "{s}/{s}.snapshot.json", .{ directory, live_session_id })).len;
    }

    fn setPublicSessionDir(self: *@This(), directory: []const u8) !void {
        if (directory.len > self.public_session_dir.len) return error.NameTooLong;
        @memcpy(self.public_session_dir[0..directory.len], directory);
        self.public_session_dir_len = directory.len;
    }

    fn resourceRoot(self: *const @This()) []const u8 {
        if (self.resource_root_len == 0) return build_options.app_root;
        return self.resource_root[0..self.resource_root_len];
    }

    fn trayIconPath(self: *const @This()) []const u8 {
        if (self.tray_icon_path_len == 0) return "assets/icon.icns";
        return self.tray_icon_path[0..self.tray_icon_path_len];
    }

    fn sessionDir(self: *const @This()) []const u8 {
        if (self.session_dir_len == 0) return build_options.app_root ++ "/.local/sessions";
        return self.session_dir[0..self.session_dir_len];
    }

    fn publicSessionDir(self: *const @This()) []const u8 {
        if (self.public_session_dir_len == 0) return build_options.app_root ++ "/.local/public-sessions";
        return self.public_session_dir[0..self.public_session_dir_len];
    }

    fn deepgramConfigPath(self: *const @This(), output: []u8) ![]const u8 {
        const directory = std.fs.path.dirname(self.sessionDir()) orelse self.sessionDir();
        return std.fmt.bufPrint(output, "{s}/config.env", .{directory});
    }

    fn deepgramApiKeyConfigured(self: *const @This()) bool {
        if (configuredEnvValue(self.env_map.get("MEETING_COMPANION_DEEPGRAM_API_KEY"))) return true;
        if (configuredEnvValue(self.env_map.get("DEEPGRAM_API_KEY"))) return true;

        var config_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const config_path = self.deepgramConfigPath(&config_path_buffer) catch return false;
        var config_buffer: [4096]u8 = undefined;
        const config = std.Io.Dir.cwd().readFile(self.io, config_path, &config_buffer) catch return false;
        return envFileHasDeepgramApiKey(config);
    }

    fn writeDeepgramApiKey(self: *const @This(), api_key: []const u8) !void {
        if (api_key.len == 0 or std.mem.indexOfAny(u8, api_key, "\r\n") != null) return error.InvalidConfigValue;

        var config_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const config_path = try self.deepgramConfigPath(&config_path_buffer);
        const cwd = std.Io.Dir.cwd();
        if (std.fs.path.dirname(config_path)) |directory| {
            try cwd.createDirPath(self.io, directory);
        }

        var existing_buffer: [4096]u8 = undefined;
        const existing = cwd.readFile(self.io, config_path, &existing_buffer) catch "";
        var config_buffer: [8192]u8 = undefined;
        const config = try rewriteDeepgramEnvConfig(&config_buffer, existing, api_key);
        try cwd.writeFile(self.io, .{ .sub_path = config_path, .data = config });
    }

    fn liveEventsPath(self: *const @This()) []const u8 {
        return self.live_events_path[0..self.live_events_path_len];
    }

    fn liveSnapshotPath(self: *const @This()) []const u8 {
        return self.live_snapshot_path[0..self.live_snapshot_path_len];
    }

    fn currentSessionId(self: *const @This()) []const u8 {
        if (self.current_session_id_len == 0) return live_session_id;
        return self.current_session_id[0..self.current_session_id_len];
    }

    fn setCurrentSessionId(self: *@This()) !void {
        const id = try std.fmt.bufPrint(&self.current_session_id, "meeting-{d}", .{monotonicMillis()});
        self.current_session_id_len = id.len;
        self.last_artifact_path_len = 0;
    }

    fn artifactPath(self: *const @This(), output: []u8) ![]const u8 {
        return std.fmt.bufPrint(output, "{s}/{s}.json", .{ self.sessionDir(), self.currentSessionId() });
    }

    fn audioRecordingPath(self: *const @This(), output: []u8) ![]const u8 {
        return std.fmt.bufPrint(output, "{s}/{s}.wav", .{ self.sessionDir(), self.currentSessionId() });
    }

    fn publicSessionPath(self: *const @This(), output: []u8) ![]const u8 {
        return std.fmt.bufPrint(output, "{s}/{s}", .{ self.publicSessionDir(), self.currentSessionId() });
    }

    fn publicTranscriptPath(self: *const @This(), output: []u8) ![]const u8 {
        return std.fmt.bufPrint(output, "{s}/{s}/transcript.txt", .{ self.publicSessionDir(), self.currentSessionId() });
    }

    fn resourcePath(self: *const @This(), relative_path: []const u8, output: []u8) ![]const u8 {
        return std.fmt.bufPrint(output, "{s}/{s}", .{ self.resourceRoot(), relative_path });
    }

    fn app(self: *@This()) zero_native.App {
        return .{
            .context = self,
            .name = "zero-native-meeting-companion",
            .source = zero_native.frontend.productionSource(.{ .dist = "frontend/dist" }),
            .source_fn = source,
            .event_fn = event,
        };
    }

    fn source(context: *anyopaque) anyerror!zero_native.WebViewSource {
        const self: *@This() = @ptrCast(@alignCast(context));
        return zero_native.frontend.sourceFromEnv(self.env_map, .{
            .dist = "frontend/dist",
            .entry = "index.html",
        });
    }

    fn event(context: *anyopaque, runtime: *zero_native.Runtime, event_value: zero_native.Event) anyerror!void {
        const self: *@This() = @ptrCast(@alignCast(context));
        self.runtime = runtime;
        switch (event_value) {
            .command => |command| {
                if (std.mem.eql(u8, command.name, "tray.action") or std.mem.eql(u8, command.name, "tray.action.1")) {
                    try self.handleTrayAction(runtime, tray_item_open);
                } else if (std.mem.eql(u8, command.name, "tray.action.2")) {
                    try self.handleTrayAction(runtime, tray_item_recording_controls);
                } else if (std.mem.eql(u8, command.name, "tray.action.3")) {
                    try self.handleTrayAction(runtime, tray_item_copy_transcript);
                }
            },
            .lifecycle => |lifecycle| switch (lifecycle) {
                .start => {
                    self.installNativeTrayIfNeeded();
                    try self.refreshTrayMenu(runtime);
                    self.refreshTrayTitleIfDue();
                },
                .frame => self.refreshTrayTitleIfDue(),
                .stop => {
                    self.finishCurrentSession() catch {};
                    self.removeNativeTrayIfNeeded();
                },
            },
        }
    }

    fn bridge(self: *@This()) zero_native.BridgeDispatcher {
        self.handlers = .{
            .{ .name = "meeting.start", .context = self, .invoke_fn = startMeeting },
            .{ .name = "meeting.stop", .context = self, .invoke_fn = stopMeeting },
            .{ .name = "meeting.status", .context = self, .invoke_fn = meetingStatus },
            .{ .name = "meeting.audio.inputs", .context = self, .invoke_fn = audioInputs },
            .{ .name = "meeting.transcript.poll", .context = self, .invoke_fn = pollTranscript },
            .{ .name = "meeting.assistant.ask", .context = self, .invoke_fn = askAssistant },
            .{ .name = "meeting.notes.generate", .context = self, .invoke_fn = generateNotes },
            .{ .name = "meeting.save", .context = self, .invoke_fn = saveMeeting },
            .{ .name = "meeting.permissions.open", .context = self, .invoke_fn = openPermissionSettings },
            .{ .name = "meeting.recordings.open", .context = self, .invoke_fn = openRecordingsFolder },
            .{ .name = "meeting.deepgram.status", .context = self, .invoke_fn = deepgramStatus },
            .{ .name = "meeting.deepgram.save", .context = self, .invoke_fn = saveDeepgramConfig },
        };

        return .{
            .policy = .{ .enabled = true, .commands = &command_policies },
            .registry = .{ .handlers = &self.handlers },
        };
    }

    fn startMeeting(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        const self: *@This() = @ptrCast(@alignCast(context));
        self.session_active = true;
        self.session_created = true;
        self.poll_count = 0;
        self.setAudioDevice(audioDeviceFromPayload(invocation.request.payload));
        self.setTranscriptLanguage(languageFromPayload(invocation.request.payload));
        try self.setCurrentSessionId();
        self.recording_started_ms = monotonicMillis();
        self.last_tray_elapsed_second = null;
        self.startLiveSidecar() catch |err| {
            self.rollbackFailedStart();
            return err;
        };
        self.refreshTrayMenuIfAvailable();
        self.refreshTrayTitleIfDue();
        return self.writeSessionJson(output);
    }

    fn stopMeeting(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));
        try self.finishCurrentSession();
        self.refreshTrayMenuIfAvailable();
        self.refreshTrayTitleIfDue();
        return self.writeSessionJson(output);
    }

    fn meetingStatus(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));
        return self.writeSessionJson(output);
    }

    fn audioInputs(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));
        return self.writeAudioInputsJson(output) catch std.fmt.bufPrint(output, "{{\"devices\":[]}}", .{});
    }

    fn pollTranscript(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));

        if (!self.session_active) {
            return std.fmt.bufPrint(output, "{{\"segments\":[]}}", .{});
        }
        self.refreshTrayMenuIfAvailable();

        if (readLiveSnapshotAt(self.io, self.liveSnapshotPath(), output)) |snapshot| {
            return snapshot;
        } else |_| {}

        return std.fmt.bufPrint(output, "{{\"segments\":[],\"status\":\"starting\"}}", .{});
    }

    fn askAssistant(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = context;
        _ = invocation;
        return std.fmt.bufPrint(output, "{{\"answer\":\"Assistant answers are generated from the visible transcript in the app UI.\"}}", .{});
    }

    fn generateNotes(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = context;
        _ = invocation;
        return std.fmt.bufPrint(output, "{{\"notes\":{{\"summary\":\"Native notes are generated from saved session artifacts after a live transcript exists.\",\"decisions\":[],\"actionItems\":[],\"risks\":[]}}}}", .{});
    }

    fn saveMeeting(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));
        var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const path = try self.ensureSessionArtifact(&path_buffer);
        if (self.waitForPublicSessionArtifacts()) {
            var public_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
            const public_path = try self.publicSessionPath(&public_path_buffer);
            return std.fmt.bufPrint(output, "{{\"path\":\"{s}\",\"publicDirectory\":\"{s}\",\"saved\":true}}", .{ path, public_path });
        }
        return std.fmt.bufPrint(output, "{{\"path\":\"{s}\",\"saved\":true}}", .{path});
    }

    fn openPermissionSettings(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        const self: *@This() = @ptrCast(@alignCast(context));
        const target = stringFieldFromPayload(invocation.request.payload, "\"target\"", "microphone");
        const granted = requestNativePermission(target);
        const url = permissionSettingsUrl(target);
        var child = try std.process.spawn(self.io, .{
            .argv = &.{ "/usr/bin/open", url },
            .stdin = .ignore,
            .stdout = .ignore,
            .stderr = .ignore,
        });
        _ = child.wait(self.io) catch {};
        return std.fmt.bufPrint(output, "{{\"opened\":true,\"granted\":{s}}}", .{if (granted) "true" else "false"});
    }

    fn openRecordingsFolder(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));
        const path = self.publicSessionDir();
        try std.Io.Dir.cwd().createDirPath(self.io, path);
        var child = try std.process.spawn(self.io, .{
            .argv = &.{ "/usr/bin/open", path },
            .stdin = .ignore,
            .stdout = .ignore,
            .stderr = .ignore,
        });
        _ = child.wait(self.io) catch {};
        return std.fmt.bufPrint(output, "{{\"opened\":true,\"path\":\"{s}\"}}", .{path});
    }

    fn deepgramStatus(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        _ = invocation;
        const self: *@This() = @ptrCast(@alignCast(context));
        var config_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const config_path = try self.deepgramConfigPath(&config_path_buffer);
        return std.fmt.bufPrint(output, "{{\"configured\":{s},\"configPath\":\"{s}\"}}", .{ if (self.deepgramApiKeyConfigured()) "true" else "false", config_path });
    }

    fn saveDeepgramConfig(context: *anyopaque, invocation: zero_native.bridge.Invocation, output: []u8) anyerror![]const u8 {
        const self: *@This() = @ptrCast(@alignCast(context));
        const api_key = stringFieldFromPayload(invocation.request.payload, "\"apiKey\"", "");
        try self.writeDeepgramApiKey(api_key);
        var config_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const config_path = try self.deepgramConfigPath(&config_path_buffer);
        return std.fmt.bufPrint(output, "{{\"saved\":true,\"configured\":true,\"configPath\":\"{s}\"}}", .{config_path});
    }

    fn setAudioDevice(self: *@This(), device: []const u8) void {
        const len = @min(device.len, self.audio_device.len);
        @memcpy(self.audio_device[0..len], device[0..len]);
        self.audio_device_len = len;
    }

    fn audioDevice(self: *const @This()) []const u8 {
        if (self.audio_device_len == 0) return default_audio_device;
        return self.audio_device[0..self.audio_device_len];
    }

    fn setTranscriptLanguage(self: *@This(), language: []const u8) void {
        const len = @min(language.len, self.transcript_language.len);
        @memcpy(self.transcript_language[0..len], language[0..len]);
        self.transcript_language_len = len;
    }

    fn transcriptLanguage(self: *const @This()) []const u8 {
        if (self.transcript_language_len == 0) return default_transcript_language;
        return self.transcript_language[0..self.transcript_language_len];
    }

    fn startLiveSidecar(self: *@This()) !void {
        self.stopLiveSidecar();
        try writeLiveSnapshotAt(self.io, self.sessionDir(), self.liveSnapshotPath(), empty_segments_json);
        var live_script_path: [std.fs.max_path_bytes]u8 = undefined;
        const script_path = try self.resourcePath("scripts/live/run-live-session.mjs", &live_script_path);

        var command_buffer: [8192]u8 = undefined;
        const command = try formatLiveSidecarCommand(&command_buffer, .{
            .script_path = script_path,
            .session_id = self.currentSessionId(),
            .artifact_dir = self.sessionDir(),
            .public_artifact_dir = self.publicSessionDir(),
            .events_path = self.liveEventsPath(),
            .snapshot_path = self.liveSnapshotPath(),
            .language = self.transcriptLanguage(),
            .device = self.audioDevice(),
        });
        const argv = [_][]const u8{
            "/bin/zsh",
            "-lc",
            command,
        };

        self.live_child = try std.process.spawn(self.io, .{
            .argv = &argv,
            .cwd = .{ .path = self.resourceRoot() },
            .stdin = .ignore,
            .stdout = .ignore,
            .stderr = .ignore,
        });
    }

    fn rollbackFailedStart(self: *@This()) void {
        self.session_active = false;
        self.recording_started_ms = null;
        self.last_tray_elapsed_second = null;
        self.stopLiveSidecar();
    }

    fn stopLiveSidecar(self: *@This()) void {
        if (self.live_child) |*child| {
            child.kill(self.io);
            self.captureArtifactPathIfPresent() catch {};
        }
        self.live_child = null;
    }

    fn writeAudioInputsJson(self: *const @This(), output: []u8) ![]const u8 {
        var audio_routing_path: [std.fs.max_path_bytes]u8 = undefined;
        const script_path = try self.resourcePath("scripts/live/audio-routing.mjs", &audio_routing_path);
        var command_buffer: [4096]u8 = undefined;
        const command = try formatAudioInputsCommand(&command_buffer, script_path);
        const result = try std.process.run(std.heap.page_allocator, self.io, .{
            .argv = &.{ "/bin/zsh", "-lc", command },
            .cwd = .{ .path = self.resourceRoot() },
            .stdout_limit = .limited(output.len),
            .stderr_limit = .limited(4096),
        });
        defer std.heap.page_allocator.free(result.stdout);
        defer std.heap.page_allocator.free(result.stderr);
        if (result.term != .exited or result.term.exited != 0) return error.AudioInputScanFailed;
        const stdout = std.mem.trim(u8, result.stdout, " \t\r\n");
        if (stdout.len == 0) return error.AudioInputScanFailed;
        if (stdout.len > output.len) return error.NoSpaceLeft;
        @memcpy(output[0..stdout.len], stdout);
        return output[0..stdout.len];
    }

    fn finishCurrentSession(self: *@This()) !void {
        const has_session_to_save = self.current_session_id_len > 0;
        self.session_active = false;
        self.session_created = true;
        self.recording_started_ms = null;
        self.last_tray_elapsed_second = null;
        self.stopLiveSidecar();

        if (has_session_to_save) {
            var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
            _ = try self.ensureSessionArtifact(&path_buffer);
        }
    }

    fn ensureSessionArtifact(self: *@This(), path_buffer: []u8) ![]const u8 {
        if (self.last_artifact_path_len > 0) {
            return self.last_artifact_path[0..self.last_artifact_path_len];
        }
        return self.saveSnapshotArtifact(path_buffer);
    }

    fn captureArtifactPathIfPresent(self: *@This()) !void {
        var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const path = try self.artifactPath(&path_buffer);
        accessPath(self.io, path) catch return;
        @memcpy(self.last_artifact_path[0..path.len], path);
        self.last_artifact_path_len = path.len;
    }

    fn saveSnapshotArtifact(self: *@This(), path_buffer: []u8) ![]const u8 {
        var artifact_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const path = try self.artifactPath(&artifact_path_buffer);
        waitForFile(self.io, path, 30, 100) catch {};
        var artifact_exists = true;
        accessPath(self.io, path) catch {
            artifact_exists = false;
        };
        if (artifact_exists) {
            @memcpy(self.last_artifact_path[0..path.len], path);
            self.last_artifact_path_len = path.len;
            return std.fmt.bufPrint(path_buffer, "{s}", .{path});
        }

        var snapshot_buffer: [128 * 1024]u8 = undefined;
        const snapshot = readLiveSnapshotAt(self.io, self.liveSnapshotPath(), &snapshot_buffer) catch empty_segments_json;
        const segments = segmentsArrayFromSnapshot(snapshot) orelse "[]";
        const segment_count = countTranscriptSegments(segments);
        const cwd = std.Io.Dir.cwd();
        try cwd.createDirPath(self.io, self.sessionDir());
        var file = try cwd.createFile(self.io, path, .{ .truncate = true });
        defer file.close(self.io);
        var audio_json_buffer: [std.fs.max_path_bytes + 512]u8 = undefined;
        const audio_json = try self.snapshotFallbackAudioJson(&audio_json_buffer);
        var artifact_buffer: [128 * 1024]u8 = undefined;
        const artifact = try std.fmt.bufPrint(&artifact_buffer, "{{\n" ++
            "  \"version\": 1,\n" ++
            "  \"session\": {{\n" ++
            "    \"id\": \"{s}\",\n" ++
            "    \"title\": \"Live meeting\",\n" ++
            "    \"endedAt\": \"{d}\",\n" ++
            "    \"source\": \"zero-native-snapshot-fallback\"{s}\n" ++
            "  }},\n" ++
            "  \"transcript\": {{\n" ++
            "    \"provider\": \"deepgram\",\n" ++
            "    \"segments\": {s}\n" ++
            "  }},\n" ++
            "  \"notes\": {{\n" ++
            "    \"summary\": \"Saved from live transcript snapshot.\",\n" ++
            "    \"actionItems\": [],\n" ++
            "    \"decisions\": [],\n" ++
            "    \"risks\": []\n" ++
            "  }}\n" ++
            "}}\n", .{ self.currentSessionId(), monotonicMillis(), audio_json, segments });
        try file.writeStreamingAll(self.io, artifact);
        try appendSessionIndexLine(self.io, self.sessionDir(), self.currentSessionId(), path, segment_count);
        @memcpy(self.last_artifact_path[0..path.len], path);
        self.last_artifact_path_len = path.len;
        return std.fmt.bufPrint(path_buffer, "{s}", .{path});
    }

    fn snapshotFallbackAudioJson(self: *const @This(), output: []u8) ![]const u8 {
        var audio_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const audio_path = try self.audioRecordingPath(&audio_path_buffer);
        accessPath(self.io, audio_path) catch return "";
        return std.fmt.bufPrint(output, ",\n" ++
            "    \"audio\": {{\n" ++
            "      \"source\": \"{s}\",\n" ++
            "      \"recording\": {{\n" ++
            "        \"path\": \"{s}\",\n" ++
            "        \"format\": \"wav\"\n" ++
            "      }}\n" ++
            "    }}", .{ self.audioDevice(), audio_path });
    }

    fn waitForPublicSessionArtifacts(self: *const @This()) bool {
        var public_transcript_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
        const public_transcript_path = self.publicTranscriptPath(&public_transcript_path_buffer) catch return false;
        waitForFile(self.io, public_transcript_path, 50, 100) catch return false;
        return true;
    }

    fn toggleRecordingFromTray(self: *@This(), runtime: *zero_native.Runtime) !void {
        if (self.session_active) {
            try self.finishCurrentSession();
        } else {
            self.session_active = true;
            self.session_created = true;
            self.poll_count = 0;
            try self.setCurrentSessionId();
            self.recording_started_ms = monotonicMillis();
            self.last_tray_elapsed_second = null;
            self.startLiveSidecar() catch |err| {
                self.rollbackFailedStart();
                return err;
            };
        }
        try self.refreshTrayMenu(runtime);
        self.refreshTrayTitleIfDue();
        try self.emitMeetingSessionEvent(runtime);
    }

    fn handleTrayAction(self: *@This(), runtime: *zero_native.Runtime, item_id: zero_native.TrayItemId) !void {
        switch (item_id) {
            tray_item_open => runtime.focusWindow(1) catch |err| switch (err) {
                error.WindowNotFound => {},
                else => return err,
            },
            tray_item_recording_controls => try self.toggleRecordingFromTray(runtime),
            tray_item_copy_transcript => {
                try self.copyTranscriptFromTray();
                try self.refreshTrayMenu(runtime);
            },
            else => {},
        }
    }

    fn nativeTrayAction(context: ?*anyopaque, item_id: u32) callconv(.c) void {
        const self: *@This() = @ptrCast(@alignCast(context orelse return));
        const runtime = self.runtime orelse return;
        self.handleTrayAction(runtime, item_id) catch {};
    }

    fn installNativeTrayIfNeeded(self: *@This()) void {
        if (!macos_status_tray or self.native_tray_installed) return;
        meeting_companion_tray_create(
            self.trayIconPath().ptr,
            self.trayIconPath().len,
            tray_tooltip.ptr,
            tray_tooltip.len,
            nativeTrayAction,
            self,
        );
        self.native_tray_installed = true;
    }

    fn removeNativeTrayIfNeeded(self: *@This()) void {
        if (!macos_status_tray or !self.native_tray_installed) return;
        meeting_companion_tray_remove();
        self.native_tray_installed = false;
        self.last_tray_elapsed_second = null;
    }

    fn copyTranscriptFromTray(self: *@This()) !void {
        var live_copy_script_path: [std.fs.max_path_bytes]u8 = undefined;
        const copy_script_path = try self.resourcePath("scripts/live/tray-copy.mjs", &live_copy_script_path);
        const argv = [_][]const u8{
            "node",
            copy_script_path,
            self.liveSnapshotPath(),
        };
        var child = try std.process.spawn(self.io, .{
            .argv = &argv,
            .cwd = .{ .path = self.resourceRoot() },
            .stdin = .ignore,
            .stdout = .ignore,
            .stderr = .ignore,
        });
        _ = child.wait(self.io) catch {};
    }

    fn refreshTrayMenuIfAvailable(self: *@This()) void {
        const runtime = self.runtime orelse return;
        self.refreshTrayMenu(runtime) catch {};
    }

    fn refreshTrayMenu(self: *@This(), runtime: *zero_native.Runtime) !void {
        var toggle_label_buffer: [32]u8 = undefined;
        const toggle_label = self.recordingToggleLabel(&toggle_label_buffer);
        const items = [_]zero_native.TrayMenuItem{
            .{ .id = tray_item_open, .label = "Open" },
            .{ .separator = true },
            .{ .id = tray_item_recording_controls, .label = toggle_label },
            .{ .id = tray_item_copy_transcript, .label = "Copy" },
        };
        if (macos_status_tray) {
            self.updateNativeTrayMenu(&items);
            return;
        }
        runtime.options.platform.services.updateTrayMenu(&items) catch |err| switch (err) {
            error.UnsupportedService => {},
            else => return err,
        };
    }

    fn updateNativeTrayMenu(self: *@This(), items: []const zero_native.TrayMenuItem) void {
        self.installNativeTrayIfNeeded();
        const count = @min(items.len, max_tray_items);
        var ids: [max_tray_items]u32 = undefined;
        var labels: [max_tray_items][*]const u8 = undefined;
        var label_lens: [max_tray_items]usize = undefined;
        var separators: [max_tray_items]c_int = undefined;
        var enabled_flags: [max_tray_items]c_int = undefined;
        for (items[0..count], 0..) |item, index| {
            ids[index] = item.id;
            labels[index] = item.label.ptr;
            label_lens[index] = item.label.len;
            separators[index] = if (item.separator) 1 else 0;
            enabled_flags[index] = if (item.enabled) 1 else 0;
        }
        meeting_companion_tray_update_menu(&ids, &labels, &label_lens, &separators, &enabled_flags, count);
    }

    fn recordingToggleLabel(self: *const @This(), buffer: []u8) []const u8 {
        if (!self.session_active) return "Start";
        var elapsed_buffer: [8]u8 = undefined;
        const elapsed = formatElapsed(self.elapsedSeconds(), &elapsed_buffer) catch "00:00";
        return std.fmt.bufPrint(buffer, "Stop {s}", .{elapsed}) catch "Stop";
    }

    fn refreshTrayTitleIfDue(self: *@This()) void {
        if (!macos_status_tray or !self.native_tray_installed) return;
        if (!self.session_active) {
            meeting_companion_tray_set_title("", 0);
            self.last_tray_elapsed_second = null;
            return;
        }

        const elapsed = self.elapsedSeconds();
        if (self.last_tray_elapsed_second == elapsed) return;

        var title_buffer: [16]u8 = undefined;
        const title = self.recordingTrayTitle(&title_buffer);
        meeting_companion_tray_set_title(title.ptr, title.len);
        self.last_tray_elapsed_second = elapsed;
        self.refreshTrayMenuIfAvailable();
    }

    fn recordingTrayTitle(self: *const @This(), buffer: []u8) []const u8 {
        if (!self.session_active) return "";
        var elapsed_buffer: [8]u8 = undefined;
        const elapsed = formatElapsed(self.elapsedSeconds(), &elapsed_buffer) catch "00:00";
        return std.fmt.bufPrint(buffer, " {s}", .{elapsed}) catch "";
    }

    fn elapsedSeconds(self: *const @This()) u64 {
        const started_ms = self.recording_started_ms orelse return 0;
        const elapsed_ms = @max(@as(i64, 0), monotonicMillis() - started_ms);
        return @intCast(@divTrunc(elapsed_ms, 1000));
    }

    fn writeSessionJson(self: *const @This(), output: []u8) ![]const u8 {
        if (self.session_active) {
            return std.fmt.bufPrint(output, "{{\"id\":\"{s}\",\"title\":\"Live meeting\",\"status\":\"active\",\"audioDevice\":\"{s}\",\"language\":\"{s}\"}}", .{ self.currentSessionId(), self.audioDevice(), self.transcriptLanguage() });
        }

        if (self.session_created) {
            return std.fmt.bufPrint(output, "{{\"id\":\"{s}\",\"title\":\"Live meeting\",\"status\":\"ended\",\"audioDevice\":\"{s}\",\"language\":\"{s}\"}}", .{ self.currentSessionId(), self.audioDevice(), self.transcriptLanguage() });
        }

        return std.fmt.bufPrint(output, "{{\"id\":\"idle\",\"title\":\"\",\"status\":\"idle\",\"audioDevice\":\"{s}\",\"language\":\"{s}\"}}", .{ self.audioDevice(), self.transcriptLanguage() });
    }

    fn emitMeetingSessionEvent(self: *const @This(), runtime: *zero_native.Runtime) !void {
        var session_buffer: [256]u8 = undefined;
        const session_json = try self.writeSessionJson(&session_buffer);
        var event_buffer: [320]u8 = undefined;
        const event_json = try std.fmt.bufPrint(&event_buffer, "{{\"source\":\"tray\",\"session\":{s}}}", .{session_json});
        runtime.options.platform.services.emitWindowEvent(1, "meeting.session", event_json) catch |err| switch (err) {
            error.UnsupportedService => {},
            else => return err,
        };
    }
};

fn meetingTrayOptions(icon_path: []const u8) zero_native.TrayOptions {
    return .{
        .icon_path = icon_path,
        .tooltip = "Meeting Companion",
        .items = &tray_menu_items,
    };
}

fn audioDeviceFromPayload(payload: []const u8) []const u8 {
    return stringFieldFromPayload(payload, "\"audioDevice\"", default_audio_device);
}

fn languageFromPayload(payload: []const u8) []const u8 {
    return stringFieldFromPayload(payload, "\"language\"", default_transcript_language);
}

fn requestNativePermission(target: []const u8) bool {
    if (std.mem.eql(u8, target, "screen-recording")) {
        return meeting_companion_request_screen_capture_permission();
    }
    return meeting_companion_request_microphone_permission();
}

fn permissionSettingsUrl(target: []const u8) []const u8 {
    if (std.mem.eql(u8, target, "screen-recording")) {
        return "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
    }
    return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
}

fn configuredEnvValue(value: ?[]const u8) bool {
    const raw = value orelse return false;
    return std.mem.trim(u8, raw, " \t\r\n").len > 0;
}

fn envFileHasDeepgramApiKey(source: []const u8) bool {
    return envFileHasNonEmptyKey(source, "MEETING_COMPANION_DEEPGRAM_API_KEY") or envFileHasNonEmptyKey(source, "DEEPGRAM_API_KEY");
}

fn envFileHasNonEmptyKey(source: []const u8, key: []const u8) bool {
    var lines = std.mem.splitScalar(u8, source, '\n');
    while (lines.next()) |line| {
        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (trimmed.len == 0 or trimmed[0] == '#') continue;
        if (!std.mem.startsWith(u8, trimmed, key)) continue;
        const after_key = trimmed[key.len..];
        if (after_key.len == 0 or after_key[0] != '=') continue;
        return std.mem.trim(u8, after_key[1..], " \t\r\"'").len > 0;
    }
    return false;
}

fn rewriteDeepgramEnvConfig(output: []u8, existing: []const u8, api_key: []const u8) ![]const u8 {
    var cursor: usize = 0;
    var lines = std.mem.splitScalar(u8, existing, '\n');
    while (lines.next()) |line| {
        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (trimmed.len == 0) continue;
        if (envLineMatchesKey(trimmed, "MEETING_COMPANION_DEEPGRAM_API_KEY")) continue;
        if (envLineMatchesKey(trimmed, "DEEPGRAM_API_KEY")) continue;
        try appendConfigLine(output, &cursor, line);
    }
    try appendConfigAssignment(output, &cursor, "MEETING_COMPANION_DEEPGRAM_API_KEY", api_key);
    return output[0..cursor];
}

fn envLineMatchesKey(line: []const u8, key: []const u8) bool {
    if (!std.mem.startsWith(u8, line, key)) return false;
    const after_key = line[key.len..];
    return after_key.len > 0 and after_key[0] == '=';
}

fn appendConfigLine(output: []u8, cursor: *usize, line: []const u8) !void {
    try appendConfigBytes(output, cursor, line);
    try appendConfigBytes(output, cursor, "\n");
}

fn appendConfigAssignment(output: []u8, cursor: *usize, key: []const u8, value: []const u8) !void {
    try appendConfigBytes(output, cursor, key);
    try appendConfigBytes(output, cursor, "=");
    try appendConfigBytes(output, cursor, value);
    try appendConfigBytes(output, cursor, "\n");
}

fn appendConfigBytes(output: []u8, cursor: *usize, bytes: []const u8) !void {
    if (cursor.* + bytes.len > output.len) return error.NoSpaceLeft;
    @memcpy(output[cursor.* .. cursor.* + bytes.len], bytes);
    cursor.* += bytes.len;
}

fn stringFieldFromPayload(payload: []const u8, field: []const u8, default_value: []const u8) []const u8 {
    const field_index = std.mem.indexOf(u8, payload, field) orelse return default_value;
    const after_field = payload[field_index + field.len ..];
    const colon_index = std.mem.indexOfScalar(u8, after_field, ':') orelse return default_value;
    var value = std.mem.trimStart(u8, after_field[colon_index + 1 ..], " \t\r\n");
    if (value.len < 2 or value[0] != '"') return default_value;
    value = value[1..];
    const end_index = std.mem.indexOfScalar(u8, value, '"') orelse return default_value;
    return value[0..end_index];
}

fn formatElapsed(total_seconds: u64, buffer: []u8) ![]const u8 {
    const minutes = total_seconds / 60;
    const seconds = total_seconds % 60;
    return std.fmt.bufPrint(buffer, "{d:0>2}:{d:0>2}", .{ minutes, seconds });
}

fn monotonicMillis() i64 {
    var ts: std.c.timespec = undefined;
    if (std.c.clock_gettime(.MONOTONIC, &ts) != 0) return 0;
    return (@as(i64, @intCast(ts.sec)) * std.time.ms_per_s) + @divTrunc(@as(i64, @intCast(ts.nsec)), std.time.ns_per_ms);
}

fn writeLiveSnapshotAt(io: std.Io, directory: []const u8, snapshot_path: []const u8, bytes: []const u8) !void {
    const cwd = std.Io.Dir.cwd();
    try cwd.createDirPath(io, directory);
    try cwd.writeFile(io, .{ .sub_path = snapshot_path, .data = bytes });
}

fn readLiveSnapshotAt(io: std.Io, snapshot_path: []const u8, output: []u8) ![]const u8 {
    const cwd = std.Io.Dir.cwd();
    const snapshot = try cwd.readFile(io, snapshot_path, output);
    if (snapshot.len == 0) return empty_segments_json;
    return snapshot;
}

fn waitForFile(io: std.Io, path: []const u8, attempts: u8, sleep_ms: u64) !void {
    var remaining = attempts;
    while (remaining > 0) : (remaining -= 1) {
        accessPath(io, path) catch {
            _ = io.sleep(.fromMilliseconds(@intCast(sleep_ms)), .awake) catch {};
            continue;
        };
        return;
    }
    return error.FileNotFound;
}

const LiveSidecarCommandArgs = struct {
    script_path: []const u8,
    session_id: []const u8,
    artifact_dir: []const u8,
    public_artifact_dir: []const u8,
    events_path: []const u8,
    snapshot_path: []const u8,
    language: []const u8,
    device: []const u8,
};

fn formatLiveSidecarCommand(output: []u8, args: LiveSidecarCommandArgs) ![]const u8 {
    var cursor: usize = 0;
    try appendShellLiteral(output, &cursor, "if ! command -v node >/dev/null 2>&1; then if [ -s \"$HOME/.nvm/nvm.sh\" ]; then . \"$HOME/.nvm/nvm.sh\"; fi; fi; exec node ");
    try appendShellArg(output, &cursor, args.script_path);
    try appendShellLiteral(output, &cursor, " --duration-ms 3600000 --session-id ");
    try appendShellArg(output, &cursor, args.session_id);
    try appendShellLiteral(output, &cursor, " --artifact-dir ");
    try appendShellArg(output, &cursor, args.artifact_dir);
    try appendShellLiteral(output, &cursor, " --public-artifact-dir ");
    try appendShellArg(output, &cursor, args.public_artifact_dir);
    try appendShellLiteral(output, &cursor, " --events-path ");
    try appendShellArg(output, &cursor, args.events_path);
    try appendShellLiteral(output, &cursor, " --snapshot-path ");
    try appendShellArg(output, &cursor, args.snapshot_path);
    try appendShellLiteral(output, &cursor, " --language ");
    try appendShellArg(output, &cursor, args.language);
    try appendShellLiteral(output, &cursor, " --device ");
    try appendShellArg(output, &cursor, args.device);
    return output[0..cursor];
}

fn formatAudioInputsCommand(output: []u8, script_path: []const u8) ![]const u8 {
    var cursor: usize = 0;
    try appendShellLiteral(output, &cursor, "if ! command -v node >/dev/null 2>&1; then if [ -s \"$HOME/.nvm/nvm.sh\" ]; then . \"$HOME/.nvm/nvm.sh\"; fi; fi; exec node ");
    try appendShellArg(output, &cursor, script_path);
    try appendShellLiteral(output, &cursor, " --list-inputs-json");
    return output[0..cursor];
}

fn appendShellLiteral(output: []u8, cursor: *usize, literal: []const u8) !void {
    if (cursor.* + literal.len > output.len) return error.NoSpaceLeft;
    @memcpy(output[cursor.* .. cursor.* + literal.len], literal);
    cursor.* += literal.len;
}

fn appendShellArg(output: []u8, cursor: *usize, arg: []const u8) !void {
    try appendShellLiteral(output, cursor, "'");
    for (arg) |byte| {
        if (byte == '\'') {
            try appendShellLiteral(output, cursor, "'\\''");
        } else {
            if (cursor.* + 1 > output.len) return error.NoSpaceLeft;
            output[cursor.*] = byte;
            cursor.* += 1;
        }
    }
    try appendShellLiteral(output, cursor, "'");
}

fn accessPath(io: std.Io, path: []const u8) !void {
    if (std.fs.path.isAbsolute(path)) {
        return std.Io.Dir.accessAbsolute(io, path, .{});
    }
    return std.Io.Dir.cwd().access(io, path, .{});
}

fn segmentsArrayFromSnapshot(snapshot: []const u8) ?[]const u8 {
    const key_index = std.mem.indexOf(u8, snapshot, "\"segments\"") orelse return null;
    const after_key = snapshot[key_index + "\"segments\"".len ..];
    const open_relative = std.mem.indexOfScalar(u8, after_key, '[') orelse return null;
    const open_index = key_index + "\"segments\"".len + open_relative;
    var depth: usize = 0;
    var index = open_index;
    while (index < snapshot.len) : (index += 1) {
        switch (snapshot[index]) {
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if (depth == 0) return snapshot[open_index .. index + 1];
            },
            else => {},
        }
    }
    return null;
}

fn countTranscriptSegments(segments_json: []const u8) usize {
    var count: usize = 0;
    var index: usize = 0;
    while (std.mem.indexOfPos(u8, segments_json, index, "\"id\"")) |match_index| {
        count += 1;
        index = match_index + 4;
    }
    return count;
}

fn appendSessionIndexLine(io: std.Io, directory: []const u8, session_id: []const u8, artifact_path: []const u8, segment_count: usize) !void {
    const cwd = std.Io.Dir.cwd();
    try cwd.createDirPath(io, directory);
    var index_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const index_path = try std.fmt.bufPrint(&index_path_buffer, "{s}/sessions.jsonl", .{directory});
    var existing_buffer: [256 * 1024]u8 = undefined;
    const existing = cwd.readFile(io, index_path, &existing_buffer) catch "";
    var line_buffer: [4096]u8 = undefined;
    const line = try std.fmt.bufPrint(&line_buffer, "{{\"id\":\"{s}\",\"title\":\"Live meeting\",\"endedAt\":\"{d}\",\"path\":\"{s}\",\"segmentCount\":{d},\"summary\":\"Saved from live transcript snapshot.\"}}\n", .{
        session_id,
        monotonicMillis(),
        artifact_path,
        segment_count,
    });
    var combined_buffer: [260 * 1024]u8 = undefined;
    const combined = try std.fmt.bufPrint(&combined_buffer, "{s}{s}", .{ existing, line });
    try cwd.writeFile(io, .{ .sub_path = index_path, .data = combined });
}

fn packagedResourceRoot(io: std.Io, output: []u8) ![]const u8 {
    var exe_dir_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const exe_dir_len = try std.process.executableDirPath(io, &exe_dir_buffer);
    const exe_dir = exe_dir_buffer[0..exe_dir_len];
    const contents_dir = std.fs.path.dirname(exe_dir) orelse return error.FileNotFound;
    const resources_dir = try std.fmt.bufPrint(output, "{s}/Resources", .{contents_dir});

    var frontend_index_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const frontend_index = try std.fmt.bufPrint(&frontend_index_buffer, "{s}/frontend/dist/index.html", .{resources_dir});
    try std.Io.Dir.accessAbsolute(io, frontend_index, .{});
    return resources_dir;
}

pub fn main(init: std.process.Init) !void {
    if (shouldRunCaptureMode(init.minimal.args, "--system-audio-capture")) {
        const argv = init.minimal.args.vector;
        const exit_code = meeting_companion_run_system_audio_capture(@intCast(argv.len), argv.ptr);
        std.process.exit(normalizeExitCode(exit_code));
    }
    if (shouldRunCaptureMode(init.minimal.args, "--microphone-capture")) {
        const argv = init.minimal.args.vector;
        const exit_code = meeting_companion_run_microphone_capture(@intCast(argv.len), argv.ptr);
        std.process.exit(normalizeExitCode(exit_code));
    }

    var app = App{ .env_map = init.environ_map, .io = init.io };
    try app.configurePaths();
    try runner.runWithOptions(app.app(), .{
        .app_name = "Meeting Companion",
        .window_title = "Meeting Companion",
        .bundle_id = "dev.zero_native.meeting-companion",
        .icon_path = "assets/icon.icns",
        .tray = if (macos_status_tray) null else meetingTrayOptions(app.trayIconPath()),
        .main_window = meetingMainWindowOptions(),
        .bridge = app.bridge(),
        .builtin_bridge = .{ .enabled = true, .commands = &builtin_policies },
        .js_window_api = true,
        .security = .{
            .permissions = &app_permissions,
            .navigation = .{
                .allowed_origins = &app_origins,
                .external_links = .{ .action = .deny },
            },
        },
    }, init);
}

fn shouldRunCaptureMode(args: std.process.Args, flag: []const u8) bool {
    if (@TypeOf(args.vector) == void) return false;
    for (args.vector[1..]) |arg| {
        if (std.mem.eql(u8, std.mem.span(arg), flag)) return true;
    }
    return false;
}

fn normalizeExitCode(exit_code: c_int) u8 {
    if (exit_code <= 0) return 0;
    if (exit_code >= 255) return 255;
    return @intCast(exit_code);
}

test "meeting companion app identity is standalone" {
    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    const app_info = app_state.app();
    try std.testing.expectEqualStrings("zero-native-meeting-companion", app_info.name);
    try std.testing.expect(app_info.event_fn != null);
}

test "meeting companion command names are stable" {
    const expected = [_][]const u8{
        "meeting.start",
        "meeting.stop",
        "meeting.status",
        "meeting.audio.inputs",
        "meeting.transcript.poll",
        "meeting.assistant.ask",
        "meeting.notes.generate",
        "meeting.save",
        "meeting.permissions.open",
        "meeting.recordings.open",
        "meeting.deepgram.status",
        "meeting.deepgram.save",
    };

    try std.testing.expectEqual(expected.len, command_policies.len);
    for (expected, 0..) |name, index| {
        try std.testing.expectEqualStrings(name, command_policies[index].name);
    }
}

test "meeting companion tray menu exposes compact recording actions" {
    const tray = meetingTrayOptions("/tmp/MeetingCompanionTray.icns");
    try std.testing.expectEqualStrings("/tmp/MeetingCompanionTray.icns", tray.icon_path);
    try std.testing.expectEqualStrings("Meeting Companion", tray.tooltip);
    try std.testing.expectEqual(@as(usize, 4), tray.items.len);
    try std.testing.expectEqual(tray_item_open, tray.items[0].id);
    try std.testing.expectEqualStrings("Open", tray.items[0].label);
    try std.testing.expect(tray.items[0].enabled);
    try std.testing.expect(tray.items[1].separator);
    try std.testing.expectEqual(tray_item_recording_controls, tray.items[2].id);
    try std.testing.expectEqualStrings("Start", tray.items[2].label);
    try std.testing.expect(tray.items[2].enabled);
    try std.testing.expectEqual(tray_item_copy_transcript, tray.items[3].id);
    try std.testing.expectEqualStrings("Copy", tray.items[3].label);
    try std.testing.expect(tray.items[3].enabled);
}

test "recording tray label includes elapsed time while active" {
    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    var label_buffer: [32]u8 = undefined;
    try std.testing.expectEqualStrings("Start", app_state.recordingToggleLabel(&label_buffer));

    app_state.session_active = true;
    app_state.recording_started_ms = monotonicMillis() - 65_000;
    const active_label = app_state.recordingToggleLabel(&label_buffer);
    try std.testing.expect(std.mem.startsWith(u8, active_label, "Stop 01:"));
}

test "recording status item title is blank when idle and shows elapsed time while active" {
    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    var title_buffer: [16]u8 = undefined;
    try std.testing.expectEqualStrings("", app_state.recordingTrayTitle(&title_buffer));

    app_state.session_active = true;
    app_state.recording_started_ms = monotonicMillis() - 65_000;
    const active_title = app_state.recordingTrayTitle(&title_buffer);
    try std.testing.expect(std.mem.startsWith(u8, active_title, " 01:"));
}

test "elapsed formatter renders compact mm:ss values" {
    var buffer: [8]u8 = undefined;
    try std.testing.expectEqualStrings("00:00", try formatElapsed(0, &buffer));
    try std.testing.expectEqualStrings("01:05", try formatElapsed(65, &buffer));
    try std.testing.expectEqualStrings("61:01", try formatElapsed(3661, &buffer));
}

test "meeting status mirrors native tray recording state" {
    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    var output: [256]u8 = undefined;

    try std.testing.expect(std.mem.indexOf(u8, try app_state.writeSessionJson(&output), "\"status\":\"idle\"") != null);

    app_state.session_active = true;
    app_state.session_created = true;
    app_state.setAudioDevice(default_audio_device);
    app_state.setTranscriptLanguage(default_transcript_language);
    const active_status = try app_state.writeSessionJson(&output);
    try std.testing.expect(std.mem.indexOf(u8, active_status, "\"status\":\"active\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, active_status, "\"audioDevice\":\"mic-system\"") != null);

    app_state.session_active = false;
    const ended_status = try app_state.writeSessionJson(&output);
    try std.testing.expect(std.mem.indexOf(u8, ended_status, "\"status\":\"ended\"") != null);
}

test "active transcript polling never fabricates fallback transcript segments" {
    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    app_state.session_active = true;
    try app_state.setSessionDir(".zig-cache/missing-live-snapshot");
    defer std.Io.Dir.cwd().deleteTree(std.testing.io, ".zig-cache/missing-live-snapshot") catch {};

    var output: [256]u8 = undefined;
    const snapshot = try App.pollTranscript(&app_state, undefined, &output);

    try std.testing.expectEqualStrings("{\"segments\":[],\"status\":\"starting\"}", snapshot);
    try std.testing.expect(std.mem.indexOf(u8, snapshot, "prototype") == null);
}

test "meeting companion window stays at compact supported size" {
    const options = meetingMainWindowOptions();
    try std.testing.expectEqualStrings("main", options.label);
    try std.testing.expectEqualStrings("Meeting Companion", options.title);
    try std.testing.expectEqual(@as(f32, 270), options.default_frame.width);
    try std.testing.expectEqual(@as(f32, 340), options.default_frame.height);
    try std.testing.expect(!options.resizable);
    try std.testing.expect(!options.restore_state);
}

test "meeting start payload selects an audio device" {
    const payload =
        \\{"audioDevice":"WH-1000XM3","language":"en-US"}
    ;
    try std.testing.expectEqualStrings("WH-1000XM3", audioDeviceFromPayload(payload));
    try std.testing.expectEqualStrings("en-US", languageFromPayload(payload));
    try std.testing.expectEqualStrings(default_audio_device, audioDeviceFromPayload("{}"));
    try std.testing.expectEqualStrings(default_transcript_language, languageFromPayload("{}"));
}

test "permission settings targets open macOS privacy panes" {
    try std.testing.expectEqualStrings(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        permissionSettingsUrl("microphone"),
    );
    try std.testing.expectEqualStrings(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        permissionSettingsUrl("screen-recording"),
    );
    try std.testing.expectEqualStrings(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        permissionSettingsUrl("unknown"),
    );
}

test "live sidecar paths separate bundled resources from writable session data" {
    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    try app_state.setResourceRoot("/tmp/Meeting Companion.app/Contents/Resources");
    try app_state.setSessionDir("/tmp/Meeting Companion Sessions");
    try app_state.setPublicSessionDir("/tmp/Meeting Companion Documents");

    var script_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const script_path = try app_state.resourcePath("scripts/live/run-live-session.mjs", &script_path_buffer);

    try std.testing.expectEqualStrings("/tmp/Meeting Companion.app/Contents/Resources/scripts/live/run-live-session.mjs", script_path);
    try std.testing.expectEqualStrings("/tmp/Meeting Companion Sessions", app_state.sessionDir());
    try std.testing.expectEqualStrings("/tmp/Meeting Companion Documents", app_state.publicSessionDir());
    try std.testing.expectEqualStrings("/tmp/Meeting Companion Sessions/meeting-live-active.snapshot.json", app_state.liveSnapshotPath());
}

test "Deepgram API key is stored in app config outside session artifacts" {
    const root = ".zig-cache/test-meeting-config";
    const directory = root ++ "/sessions";
    const cwd = std.Io.Dir.cwd();
    defer cwd.deleteTree(std.testing.io, root) catch {};

    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();

    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    try app_state.setSessionDir(directory);

    var config_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const config_path = try app_state.deepgramConfigPath(&config_path_buffer);
    try std.testing.expectEqualStrings(root ++ "/config.env", config_path);
    try std.testing.expect(!app_state.deepgramApiKeyConfigured());

    try app_state.writeDeepgramApiKey("dg_test_secret");
    try std.testing.expect(app_state.deepgramApiKeyConfigured());

    const contents = try cwd.readFileAlloc(std.testing.io, config_path, std.testing.allocator, .limited(4096));
    defer std.testing.allocator.free(contents);
    try std.testing.expect(std.mem.indexOf(u8, contents, "MEETING_COMPANION_DEEPGRAM_API_KEY=dg_test_secret") != null);
}

test "live sidecar shell command can resolve node from Finder app environment" {
    var command_buffer: [4096]u8 = undefined;
    const command = try formatLiveSidecarCommand(&command_buffer, .{
        .script_path = "/Applications/Meeting Companion.app/Contents/Resources/scripts/live/run-live-session.mjs",
        .session_id = "meeting-1",
        .artifact_dir = "/Users/example/Library/Application Support/Meeting Companion/sessions",
        .public_artifact_dir = "/Users/example/Documents/Meeting Companion",
        .events_path = "/Users/example/Library/Application Support/Meeting Companion/sessions/meeting-live-active.jsonl",
        .snapshot_path = "/Users/example/Library/Application Support/Meeting Companion/sessions/meeting-live-active.snapshot.json",
        .language = "ru",
        .device = default_audio_device,
    });

    try std.testing.expect(std.mem.indexOf(u8, command, ". \"$HOME/.nvm/nvm.sh\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "exec node") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "'/Applications/Meeting Companion.app/Contents/Resources/scripts/live/run-live-session.mjs'") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "'/Users/example/Library/Application Support/Meeting Companion/sessions'") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "--public-artifact-dir '/Users/example/Documents/Meeting Companion'") != null);
}

test "audio input scanner shell command can resolve node from Finder app environment" {
    var command_buffer: [4096]u8 = undefined;
    const command = try formatAudioInputsCommand(
        &command_buffer,
        "/Applications/Meeting Companion.app/Contents/Resources/scripts/live/audio-routing.mjs",
    );

    try std.testing.expect(std.mem.indexOf(u8, command, ". \"$HOME/.nvm/nvm.sh\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "exec node") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "'/Applications/Meeting Companion.app/Contents/Resources/scripts/live/audio-routing.mjs'") != null);
    try std.testing.expect(std.mem.indexOf(u8, command, "--list-inputs-json") != null);
}

test "live snapshot reader returns renderer payload" {
    const cwd = std.Io.Dir.cwd();
    const directory = ".zig-cache/test-meeting-live-sessions";
    const snapshot_path = ".zig-cache/test-meeting-live-sessions/snapshot.json";
    cwd.deleteTree(std.testing.io, directory) catch {};
    defer cwd.deleteTree(std.testing.io, directory) catch {};

    try writeLiveSnapshotAt(std.testing.io, directory, snapshot_path, "{\"segments\":[{\"id\":\"dg-1\",\"speaker\":\"Unknown\",\"text\":\"hello\",\"offsetMs\":0}]}\n");

    var output: [512]u8 = undefined;
    const snapshot = try readLiveSnapshotAt(std.testing.io, snapshot_path, &output);

    try std.testing.expect(std.mem.indexOf(u8, snapshot, "\"id\":\"dg-1\"") != null);
}

test "snapshot segment extractor returns the transcript array" {
    const snapshot =
        \\{"segments":[{"id":"dg-1","speaker":"Unknown","text":"hello","offsetMs":0}],"status":"listening"}
    ;
    const segments = segmentsArrayFromSnapshot(snapshot) orelse return error.TestExpectedEqual;
    try std.testing.expect(std.mem.startsWith(u8, segments, "[{\"id\":\"dg-1\""));
    try std.testing.expect(std.mem.endsWith(u8, segments, "}]"));
}

test "meeting save fallback writes real snapshot transcript artifact" {
    const directory = ".zig-cache/test-meeting-artifacts";
    const cwd = std.Io.Dir.cwd();
    cwd.deleteTree(std.testing.io, directory) catch {};
    defer cwd.deleteTree(std.testing.io, directory) catch {};

    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();
    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    try app_state.setSessionDir(directory);
    try app_state.setCurrentSessionId();
    try writeLiveSnapshotAt(std.testing.io, directory, app_state.liveSnapshotPath(), "{\"segments\":[{\"id\":\"dg-1\",\"speaker\":\"Unknown\",\"text\":\"real transcript\",\"offsetMs\":0,\"isFinal\":true}]}\n");

    var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const path = try app_state.saveSnapshotArtifact(&path_buffer);
    const contents = try cwd.readFileAlloc(std.testing.io, path, std.testing.allocator, .limited(4096));
    defer std.testing.allocator.free(contents);

    try std.testing.expect(std.mem.indexOf(u8, contents, "\"source\": \"zero-native-snapshot-fallback\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, contents, "\"real transcript\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, contents, "\"segments\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, contents, "\"notes\"") != null);

    const index_contents = try cwd.readFileAlloc(std.testing.io, ".zig-cache/test-meeting-artifacts/sessions.jsonl", std.testing.allocator, .limited(4096));
    defer std.testing.allocator.free(index_contents);
    try std.testing.expect(std.mem.indexOf(u8, index_contents, "\"segmentCount\":1") != null);
    try std.testing.expect(std.mem.indexOf(u8, index_contents, path) != null);
}

test "meeting save fallback references captured audio recording when present" {
    const directory = ".zig-cache/test-meeting-audio-artifacts";
    const cwd = std.Io.Dir.cwd();
    cwd.deleteTree(std.testing.io, directory) catch {};
    defer cwd.deleteTree(std.testing.io, directory) catch {};

    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();
    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    try app_state.setSessionDir(directory);
    try app_state.setCurrentSessionId();
    try writeLiveSnapshotAt(std.testing.io, directory, app_state.liveSnapshotPath(), "{\"segments\":[{\"id\":\"dg-audio\",\"speaker\":\"Unknown\",\"text\":\"audio artifact transcript\",\"offsetMs\":0,\"isFinal\":true}]}\n");

    var audio_path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const audio_path = try std.fmt.bufPrint(&audio_path_buffer, "{s}/{s}.wav", .{ directory, app_state.currentSessionId() });
    try cwd.createDirPath(std.testing.io, directory);
    var audio_file = try cwd.createFile(std.testing.io, audio_path, .{ .truncate = true });
    try audio_file.writeStreamingAll(std.testing.io, "RIFF fake wav");
    audio_file.close(std.testing.io);

    var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const path = try app_state.saveSnapshotArtifact(&path_buffer);
    const contents = try cwd.readFileAlloc(std.testing.io, path, std.testing.allocator, .limited(4096));
    defer std.testing.allocator.free(contents);

    try std.testing.expect(std.mem.indexOf(u8, contents, "\"audio\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, contents, "\"recording\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, contents, audio_path) != null);
}

test "meeting stop persists live snapshot when final sidecar artifact is missing" {
    const directory = ".zig-cache/test-meeting-stop-save";
    const cwd = std.Io.Dir.cwd();
    cwd.deleteTree(std.testing.io, directory) catch {};
    defer cwd.deleteTree(std.testing.io, directory) catch {};

    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();
    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    try app_state.setSessionDir(directory);
    try app_state.setCurrentSessionId();
    app_state.session_active = true;
    app_state.session_created = true;
    try writeLiveSnapshotAt(std.testing.io, directory, app_state.liveSnapshotPath(), "{\"segments\":[{\"id\":\"dg-stop\",\"speaker\":\"Unknown\",\"text\":\"stop saved transcript\",\"offsetMs\":0,\"isFinal\":true}]}\n");

    var output: [256]u8 = undefined;
    _ = try App.stopMeeting(&app_state, undefined, &output);

    var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const path = try app_state.artifactPath(&path_buffer);
    const contents = try cwd.readFileAlloc(std.testing.io, path, std.testing.allocator, .limited(4096));
    defer std.testing.allocator.free(contents);

    try std.testing.expect(std.mem.indexOf(u8, contents, "\"stop saved transcript\"") != null);
    try std.testing.expect(app_state.last_artifact_path_len > 0);
}

test "app lifecycle stop persists active live snapshot before shutdown" {
    const directory = ".zig-cache/test-meeting-lifecycle-stop-save";
    const cwd = std.Io.Dir.cwd();
    cwd.deleteTree(std.testing.io, directory) catch {};
    defer cwd.deleteTree(std.testing.io, directory) catch {};

    var env_map = std.process.Environ.Map.init(std.testing.allocator);
    defer env_map.deinit();
    var app_state = App{ .env_map = &env_map, .io = std.testing.io };
    try app_state.setSessionDir(directory);
    try app_state.setCurrentSessionId();
    app_state.session_active = true;
    app_state.session_created = true;
    try writeLiveSnapshotAt(std.testing.io, directory, app_state.liveSnapshotPath(), "{\"segments\":[{\"id\":\"dg-exit\",\"speaker\":\"Unknown\",\"text\":\"exit saved transcript\",\"offsetMs\":0,\"isFinal\":true}]}\n");

    try App.event(&app_state, undefined, .{ .lifecycle = .stop });

    var path_buffer: [std.fs.max_path_bytes]u8 = undefined;
    const path = try app_state.artifactPath(&path_buffer);
    const contents = try cwd.readFileAlloc(std.testing.io, path, std.testing.allocator, .limited(4096));
    defer std.testing.allocator.free(contents);

    try std.testing.expect(std.mem.indexOf(u8, contents, "\"exit saved transcript\"") != null);
    try std.testing.expect(!app_state.session_active);
}
