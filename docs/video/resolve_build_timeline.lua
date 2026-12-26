-- Sentinel: builds the Congressional App Challenge video timeline in the current project.
-- Generated from the take in footage/talk.mov. Run it from Workspace > Scripts. Safe to run again:
-- each run makes a new timeline, and recordings added to footage/ since then are picked up.
-- Recordings can be .mov or .mp4. footage/inpoints.txt can hold "name seconds" lines to skip the start of one.
-- Progress and errors go to docs/video/resolve_build.log as well as the Console.
local ROOT = "/Users/avinagrawal/Downloads/Congressional App Challenge"
local LOG = (function() local ok, f = pcall(function() return io.open(ROOT .. "/docs/video/resolve_build.log", "w") end); return ok and f or nil end)()
local function log(s) print("Sentinel: " .. s); if LOG then LOG:write(s, "\n"); LOG:flush() end end
-- Resolve hands lists to Lua as tables; keep only the objects in them, whichever side they are on
local function list(t)
  local out = {}
  if type(t) ~= "table" then return out end
  for k, v in pairs(t) do
    if type(v) == "userdata" or type(v) == "table" then out[#out + 1] = v
    elseif type(k) == "userdata" or type(k) == "table" then out[#out + 1] = k end
  end
  return out
end
local function main()
local resolve = resolve or (Resolve and Resolve()) or bmd.scriptapp("Resolve")
local project = resolve:GetProjectManager():GetCurrentProject()
log("project " .. tostring(project:GetName()))
local mp = project:GetMediaPool()
local function exists(p) local f = io.open(p, "r"); if f then f:close(); return true end; return false end
local root = mp:GetRootFolder()
local bin
for _, f in ipairs(list(root:GetSubFolderList())) do if f:GetName() == "Sentinel" then bin = f end end
bin = bin or mp:AddSubFolder(root, "Sentinel") or root
mp:SetCurrentFolder(bin)
local items = {}
for _, it in ipairs(list(bin:GetClipList())) do items[it:GetClipProperty("File Path")] = it end
local IN = {}
local fh = io.open(ROOT .. "/footage/inpoints.txt", "r")
if fh then for line in fh:lines() do local k, v = line:match("^%s*([%w%-]+)%s+([%d%.]+)"); if k then IN[k] = tonumber(v) end end; fh:close() end
local EXT = {"", ".mov", ".mp4", ".MOV", ".MP4", ".m4v"}
local function get(rel)
  for _, e in ipairs(EXT) do
    local p = ROOT .. "/" .. rel .. e
    if items[p] then return items[p] end
    if exists(p) then
      local it = list(mp:ImportMedia({p}))[1]
      if it then items[p] = it; log("imported " .. rel .. e); return it end
      log("could not import " .. rel .. e); return nil
    end
  end
  log("missing " .. rel .. " (skipped)"); return nil
end
project:SetSetting("timelineFrameRate", "30")
project:SetSetting("timelineResolutionWidth", "1920")
project:SetSetting("timelineResolutionHeight", "1080")
local tl = mp:CreateEmptyTimeline("Sentinel " .. os.date("%H.%M.%S"))
if not tl then error("could not make a new timeline") end
project:SetCurrentTimeline(tl)
for _ = 1, 4 do if tl:GetTrackCount("video") < 4 then tl:AddTrack("video") end end
local fps = tonumber(tl:GetSetting("timelineFrameRate")) or 30
local start = tl:GetStartFrame()
log("timeline " .. tl:GetName() .. " at " .. fps .. " fps, starts at frame " .. start)
local F = function(sec) return math.floor(sec * fps + 0.5) end
-- endFrame is the last frame used, so a piece [s0, s1) ends at s1 - 1
local placed, failed = 0, 0
local function place(it, s0, s1, track, rec, mtype)
  local info = {mediaPoolItem = it, startFrame = s0, endFrame = s1 - 1, trackIndex = track, recordFrame = rec}
  if mtype then info.mediaType = mtype end
  local ti = list(mp:AppendToTimeline({info}))[1]
  if ti then placed = placed + 1 else failed = failed + 1 end
  return ti
end
-- the talk: one piece per line, so the demos can run longer than the words
local talk = get("footage/talk.mov")
local tfps = talk and tonumber(talk:GetClipProperty("FPS")) or 30
local cur = start + F(1.0)
local function line(a, b, hold)
  local s0, s1 = math.floor(a * tfps + 0.5), math.floor(b * tfps + 0.5)
  if talk then place(talk, s0, s1, 1, cur) end
  cur = cur + math.floor((s1 - s0) * fps / tfps + 0.5) + F(hold)
end
line(3.69, 6.49, 0.0)
line(6.49, 12.29, 0.0)
line(12.29, 17.8, 0.0)
line(17.8, 22.8, 0.0)
line(22.8, 35.75, 0.0)
line(35.75, 37.72, 0.0)
line(37.72, 46.28, 0.0)
line(46.28, 55.94, 0.0)
line(55.94, 59.4, 6.0)
line(62.86, 80.26, 0.0)
line(80.26, 88.96, 0.0)
line(88.96, 99.25, 0.0)
line(99.25, 113.09, 0.6)
line(113.09, 125.21, 0.0)
line(125.21, 141.8, 0.0)
line(141.8, 147.01, 0.0)
line(147.01, 156.9, 0.0)
-- cards, charts, code, and demo recordings
local function still(track, rel, t, d)
  local it = get(rel); if not it then return end
  local rec, n = start + F(t), F(t + d) - F(t)
  local ti = place(it, 0, n, track, rec, 1)
  local got = ti and ti:GetDuration() or 0
  for _ = 1, 30 do
    if got >= n then break end
    local more = place(it, 0, math.min(n - got, F(4)), track, rec + got, 1)
    local m = more and more:GetDuration() or 0
    if m <= 0 then break end
    got = got + m
  end
end
-- a phone recording (taller than wide) goes in the phone-shaped space on the demo card; anything else fills the frame
local function video(track, rel, t, d, kind, key)
  local it = get(rel); if not it then return end
  local vfps = tonumber(it:GetClipProperty("FPS")) or fps
  local w, h = tostring(it:GetClipProperty("Resolution") or ""):match("(%d+)%s*x%s*(%d+)")
  local tall = w and tonumber(h) > tonumber(w)
  local s0 = math.floor((IN[key] or 0) * vfps + 0.5)
  local ti = place(it, s0, s0 + math.floor((F(t + d) - F(t)) * vfps / fps + 0.5), track, start + F(t), 1)
  if ti and kind == "slot" and tall then ti:SetProperty("ZoomX", 0.8); ti:SetProperty("ZoomY", 0.8); ti:SetProperty("Pan", -442) end
end
video(2, "footage/dresser", 0.0, 3.8, "full", "dresser")
still(2, "docs/video/stills/stat-cdc.png", 9.6, 5.51)
still(2, "docs/video/stills/title.png", 19.01, 2.0)
still(2, "docs/video/stills/three.png", 33.06, 1.97)
still(2, "docs/video/stills/diagram.png", 35.03, 4.708)
still(2, "docs/video/figures/01-sonar-range-profile.png", 39.738, 3.852)
still(2, "docs/video/stills/code-chirp-0.png", 47.06, 2.2)
still(2, "docs/video/stills/code-chirp.png", 49.26, 3.99)
still(2, "docs/video/stills/demo-breathing.png", 53.25, 9.46)
video(3, "footage/demo1", 53.25, 9.46, "slot", "demo1")
still(2, "docs/video/stills/code-cnn-0.png", 62.71, 6.96)
still(2, "docs/video/stills/code-cnn.png", 69.67, 10.44)
still(2, "docs/video/stills/code-phone-0.png", 80.11, 3.48)
still(2, "docs/video/stills/code-phone.png", 83.59, 5.22)
still(2, "docs/video/figures/08-stress-test.png", 88.81, 5.04)
still(2, "docs/video/figures/09-dog-false-alarms.png", 93.85, 5.25)
still(2, "docs/video/stills/demo-fall.png", 99.1, 14.44)
video(3, "footage/demo2-phone", 99.1, 11.2, "slot", "demo2-phone")
video(3, "footage/demo2-screen", 110.3, 3.24, "full", "demo2-screen")
still(4, "docs/video/stills/label-reenactment.png", 99.1, 14.44)
still(2, "docs/video/stills/demo-design.png", 120.75, 4.91)
video(3, "footage/demo2-screen", 120.75, 4.91, "full", "demo2-design")
still(2, "docs/video/stills/people.png", 132.35, 4.1)
video(2, "footage/dresser", 142.25, 5.21, "full", "dresser")
still(2, "docs/video/stills/end.png", 157.35, 3.0)
-- a marker at each line, with what goes there
tl:AddMarker(F(1.0), "Blue", "Clip 01", "Hook: dark bedroom", 1)
tl:AddMarker(F(3.8), "Blue", "Clip 02", "On camera", 1)
tl:AddMarker(F(9.6), "Blue", "Clip 03", "CDC statistic", 1)
tl:AddMarker(F(15.11), "Blue", "Clip 04", "Name + title card", 1)
tl:AddMarker(F(20.11), "Blue", "Clip 05", "Purpose (on camera)", 1)
tl:AddMarker(F(33.06), "Blue", "Clip 06", "Three technologies", 1)
tl:AddMarker(F(35.03), "Blue", "Clip 07", "Tech 1: sonar", 1)
tl:AddMarker(F(43.59), "Blue", "Clip 08", "Code: chirp", 1)
tl:AddMarker(F(53.25), "Blue", "Clip 09", "Demo 1: breathing (6 s hold for the flat line)", 1)
tl:AddMarker(F(62.71), "Blue", "Clip 10", "Tech 2: neural network", 1)
tl:AddMarker(F(80.11), "Blue", "Clip 11", "Code: TypeScript", 1)
tl:AddMarker(F(88.81), "Blue", "Clip 12", "Honest numbers", 1)
tl:AddMarker(F(99.1), "Blue", "Clip 13", "Demo 2: reenactment", 1)
tl:AddMarker(F(113.54), "Blue", "Clip 14", "Simple on purpose", 1)
tl:AddMarker(F(125.66), "Blue", "Clip 15", "Families", 1)
tl:AddMarker(F(142.25), "Blue", "Clip 16", "Callback", 1)
tl:AddMarker(F(147.46), "Blue", "Clip 17", "Message + end card", 1)
log("timeline built: " .. placed .. " pieces placed, " .. failed .. " failed, " .. string.format("%.1f", 160.35) .. " seconds")
end
local ok, err = pcall(main)
if LOG then if not ok then LOG:write("ERROR: ", tostring(err), "\n") end; LOG:close() end
if not ok then error(err, 0) end
