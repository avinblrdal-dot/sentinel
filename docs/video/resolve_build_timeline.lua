-- Sentinel: builds the Congressional App Challenge video timeline in the current project.
-- Generated from the take in footage/talk.mov. Run it from Workspace > Scripts. Safe to run again:
-- each run makes a new timeline, and recordings added to footage/ since then are picked up.
local ROOT = "/Users/avinagrawal/Downloads/Congressional App Challenge"
local resolve = resolve or (Resolve and Resolve()) or bmd.scriptapp("Resolve")
local project = resolve:GetProjectManager():GetCurrentProject()
local mp = project:GetMediaPool()
local function exists(p) local f = io.open(p, "r"); if f then f:close(); return true end; return false end
local root = mp:GetRootFolder()
local bin
for _, f in pairs(root:GetSubFolderList()) do if f:GetName() == "Sentinel" then bin = f end end
bin = bin or mp:AddSubFolder(root, "Sentinel")
mp:SetCurrentFolder(bin)
local items = {}
for _, it in pairs(bin:GetClipList()) do items[it:GetClipProperty("File Path")] = it end
local function get(rel)
  local p = ROOT .. "/" .. rel
  if items[p] then return items[p] end
  if not exists(p) then print("Sentinel: missing " .. rel .. " (skipped)"); return nil end
  local r = mp:ImportMedia({p})
  if r and r[1] then items[p] = r[1]; return r[1] end
  print("Sentinel: could not import " .. rel); return nil
end
project:SetSetting("timelineFrameRate", "30")
project:SetSetting("timelineResolutionWidth", "1920")
project:SetSetting("timelineResolutionHeight", "1080")
local tl = mp:CreateEmptyTimeline("Sentinel " .. os.date("%H.%M.%S"))
project:SetCurrentTimeline(tl)
while tl:GetTrackCount("video") < 4 do tl:AddTrack("video") end
local fps = tonumber(tl:GetSetting("timelineFrameRate")) or 30
local start = tl:GetStartFrame()
local F = function(sec) return math.floor(sec * fps + 0.5) end
local function place(info) local r = mp:AppendToTimeline({info}); return r and r[1] end
-- the talk: one piece per line, so the demos can run longer than the words
local talk = get("footage/talk.mov")
local tfps = talk and tonumber(talk:GetClipProperty("FPS")) or 30
if talk then place({mediaPoolItem = talk, startFrame = 3.69 * tfps, endFrame = 6.49 * tfps, trackIndex = 1, recordFrame = start + F(1.0)}) end
if talk then place({mediaPoolItem = talk, startFrame = 6.49 * tfps, endFrame = 12.29 * tfps, trackIndex = 1, recordFrame = start + F(3.8)}) end
if talk then place({mediaPoolItem = talk, startFrame = 12.29 * tfps, endFrame = 17.8 * tfps, trackIndex = 1, recordFrame = start + F(9.6)}) end
if talk then place({mediaPoolItem = talk, startFrame = 17.8 * tfps, endFrame = 22.8 * tfps, trackIndex = 1, recordFrame = start + F(15.11)}) end
if talk then place({mediaPoolItem = talk, startFrame = 22.8 * tfps, endFrame = 35.75 * tfps, trackIndex = 1, recordFrame = start + F(20.11)}) end
if talk then place({mediaPoolItem = talk, startFrame = 35.75 * tfps, endFrame = 37.72 * tfps, trackIndex = 1, recordFrame = start + F(33.06)}) end
if talk then place({mediaPoolItem = talk, startFrame = 37.72 * tfps, endFrame = 46.28 * tfps, trackIndex = 1, recordFrame = start + F(35.03)}) end
if talk then place({mediaPoolItem = talk, startFrame = 46.28 * tfps, endFrame = 55.94 * tfps, trackIndex = 1, recordFrame = start + F(43.59)}) end
if talk then place({mediaPoolItem = talk, startFrame = 55.94 * tfps, endFrame = 62.86 * tfps, trackIndex = 1, recordFrame = start + F(53.25)}) end
if talk then place({mediaPoolItem = talk, startFrame = 62.86 * tfps, endFrame = 80.26 * tfps, trackIndex = 1, recordFrame = start + F(66.17)}) end
if talk then place({mediaPoolItem = talk, startFrame = 80.26 * tfps, endFrame = 88.96 * tfps, trackIndex = 1, recordFrame = start + F(83.57)}) end
if talk then place({mediaPoolItem = talk, startFrame = 88.96 * tfps, endFrame = 99.25 * tfps, trackIndex = 1, recordFrame = start + F(92.27)}) end
if talk then place({mediaPoolItem = talk, startFrame = 99.25 * tfps, endFrame = 113.09 * tfps, trackIndex = 1, recordFrame = start + F(102.56)}) end
if talk then place({mediaPoolItem = talk, startFrame = 113.09 * tfps, endFrame = 125.21 * tfps, trackIndex = 1, recordFrame = start + F(121.4)}) end
if talk then place({mediaPoolItem = talk, startFrame = 125.21 * tfps, endFrame = 141.8 * tfps, trackIndex = 1, recordFrame = start + F(133.52)}) end
if talk then place({mediaPoolItem = talk, startFrame = 141.8 * tfps, endFrame = 147.01 * tfps, trackIndex = 1, recordFrame = start + F(150.11)}) end
if talk then place({mediaPoolItem = talk, startFrame = 147.01 * tfps, endFrame = 156.9 * tfps, trackIndex = 1, recordFrame = start + F(155.32)}) end
-- cards, charts, code, and demo recordings
local function still(track, rel, t, d)
  local it = get(rel); if not it then return end
  local n, rec = F(d), start + F(t)
  local ti = place({mediaPoolItem = it, startFrame = 0, endFrame = n, trackIndex = track, recordFrame = rec, mediaType = 1})
  local got = ti and ti:GetDuration() or 0
  while got < n do
    local k = math.min(n - got, F(4))
    local more = place({mediaPoolItem = it, startFrame = 0, endFrame = k, trackIndex = track, recordFrame = rec + got, mediaType = 1})
    if not more then break end
    got = got + more:GetDuration()
  end
end
local function video(track, rel, t, d, kind)
  local it = get(rel); if not it then return end
  local vfps = tonumber(it:GetClipProperty("FPS")) or fps
  local ti = place({mediaPoolItem = it, startFrame = 0, endFrame = math.floor(d * vfps), trackIndex = track, recordFrame = start + F(t), mediaType = 1})
  if ti and kind == "slot" then ti:SetProperty("ZoomX", 0.8); ti:SetProperty("ZoomY", 0.8); ti:SetProperty("Pan", -442) end
end
video(2, "footage/dresser.mov", 0.0, 3.8, "full")
still(2, "docs/video/stills/stat-cdc.png", 9.6, 5.51)
still(2, "docs/video/stills/title.png", 19.01, 2.0)
still(2, "docs/video/stills/three.png", 33.06, 1.97)
still(2, "docs/video/stills/diagram.png", 35.03, 4.708)
still(2, "docs/video/figures/01-sonar-range-profile.png", 39.738, 3.852)
still(2, "docs/video/stills/code-chirp-0.png", 47.06, 2.2)
still(2, "docs/video/stills/code-chirp.png", 49.26, 3.99)
still(2, "docs/video/stills/demo-breathing.png", 53.25, 12.92)
video(3, "footage/demo1-phone.mp4", 53.25, 12.92, "slot")
still(2, "docs/video/stills/code-cnn-0.png", 66.17, 6.96)
still(2, "docs/video/stills/code-cnn.png", 73.13, 10.44)
still(2, "docs/video/stills/code-phone-0.png", 83.57, 3.48)
still(2, "docs/video/stills/code-phone.png", 87.05, 5.22)
still(2, "docs/video/figures/08-stress-test.png", 92.27, 5.04)
still(2, "docs/video/figures/09-dog-false-alarms.png", 97.31, 5.25)
still(2, "docs/video/stills/demo-fall.png", 102.56, 18.84)
video(3, "footage/demo2-phone.mp4", 102.56, 11.304, "slot")
video(3, "footage/demo2-mac.mov", 113.864, 7.536, "full")
still(4, "docs/video/stills/label-reenactment.png", 102.56, 18.84)
still(2, "docs/video/stills/demo-design.png", 128.61, 4.91)
video(3, "footage/demo2-phone.mp4", 128.61, 4.91, "slot")
still(2, "docs/video/stills/people.png", 140.21, 4.1)
video(2, "footage/dresser.mov", 150.11, 5.21, "full")
still(2, "docs/video/stills/end.png", 165.21, 3.0)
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
tl:AddMarker(F(66.17), "Blue", "Clip 10", "Tech 2: neural network", 1)
tl:AddMarker(F(83.57), "Blue", "Clip 11", "Code: TypeScript", 1)
tl:AddMarker(F(92.27), "Blue", "Clip 12", "Honest numbers", 1)
tl:AddMarker(F(102.56), "Blue", "Clip 13", "Demo 2: reenactment (5 s hold; speed the countdown up 4x)", 1)
tl:AddMarker(F(121.4), "Blue", "Clip 14", "Simple on purpose", 1)
tl:AddMarker(F(133.52), "Blue", "Clip 15", "Families", 1)
tl:AddMarker(F(150.11), "Blue", "Clip 16", "Callback", 1)
tl:AddMarker(F(155.32), "Blue", "Clip 17", "Message + end card", 1)
print("Sentinel: timeline built, " .. string.format("%.1f", 168.21) .. " seconds")
