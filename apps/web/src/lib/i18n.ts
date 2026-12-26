// Language: English (the app's own text) or Vietnamese. Vietnamese is applied by swapping text
// as it appears on the page: an exact phrase list, then patterns for text with names and
// numbers in it. Player names, spot names and keys are never in the list, so they stay as typed.
import {signal} from '@preact/signals';

export type Lang = 'en' | 'vi';
const KEY = 'tq.lang';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {
    /* private mode */
  }
  return typeof navigator !== 'undefined' &&
    navigator.language?.toLowerCase().startsWith('vi')
    ? 'vi'
    : 'en';
}

export const lang = signal<Lang>(initial());

export function setLang(l: Lang) {
  lang.value = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* private mode */
  }
  document.documentElement.lang = l;
  retranslateAll();
}

// ---------- the Vietnamese phrase list ----------

const VIETNAMESE: Record<string, string> = {
  // EXP sharing
  'Full website': 'Trang web đầy đủ',
  'Overlay view': 'Giao diện overlay',
  '🔒 Nobody sees your screen. The overlay only shares your level and EXP % with people viewing this queue.':
    '🔒 Không ai thấy màn hình của bạn. Overlay chỉ chia sẻ cấp và % EXP với người đang xem hàng chờ này.',
  'The app was just updated. Reload the page (or reopen the overlay) and try again.':
    'Ứng dụng vừa được cập nhật. Hãy tải lại trang (hoặc mở lại overlay) rồi thử lại.',
  Reload: 'Tải lại',
  'Leave queue': 'Rời hàng chờ',
  'Leave this queue? You stop co-leading and leave the party.':
    'Rời hàng chờ này? Bạn sẽ thôi làm phó đội trưởng và rời tổ đội.',
  'Report a problem': 'Báo lỗi',
  'Report a problem with EXP reading': 'Báo lỗi đọc EXP',
  'Sends a picture of the bottom of your game window (the status bar, maybe chat above it), what the overlay read, and your window size and browser.':
    'Gửi hình phần dưới cửa sổ game (thanh trạng thái, có thể cả khung chat), những gì overlay đọc được, kích thước cửa sổ và trình duyệt.',
  'What went wrong? (optional)': 'Lỗi là gì? (không bắt buộc)',
  'Send report': 'Gửi báo lỗi',
  'Sending…': 'Đang gửi…',
  'Thanks! Report sent.': 'Cảm ơn! Đã gửi báo lỗi.',
  'Couldn’t send the report. Try again in a moment.':
    'Không gửi được. Hãy thử lại sau.',
  'On a Mac, play the game in a window, not full screen (the green button): the overlay can’t show over full-screen apps.':
    'Trên Mac, hãy chơi game ở chế độ cửa sổ, không toàn màn hình (nút màu xanh lá): overlay không hiện được trên ứng dụng toàn màn hình.',
  'Safari can’t keep this on top of the game. Open the site in Chrome or Edge.':
    'Safari không giữ được cửa sổ này nằm trên game. Hãy mở trang bằng Chrome hoặc Edge.',
  'This browser can’t keep this on top of the game. Open the site in Chrome or Edge.':
    'Trình duyệt này không giữ được cửa sổ này nằm trên game. Hãy mở trang bằng Chrome hoặc Edge.',
  'Close or leave it to open a new one.':
    'Đóng hoặc rời hàng đó để mở hàng mới.',
  'You’re in a queue already.': 'Bạn đang ở trong một hàng chờ rồi.',
  'Share again': 'Chia sẻ lại',
  'Share again (pick the window)': 'Chia sẻ lại (chọn cửa sổ)',
  'What the overlay sees': 'Overlay đang thấy gì',
  'Hide what it sees': 'Ẩn',
  'Save this picture': 'Lưu hình này',
  'The game’s picture is black or frozen. In full-screen mode the browser can’t see the game: switch it to windowed (or borderless window) mode.':
    'Hình ảnh game bị đen hoặc đứng yên. Ở chế độ toàn màn hình, trình duyệt không thấy được game: hãy chuyển game sang chế độ cửa sổ (hoặc cửa sổ không viền).',
  'The game’s picture is black or frozen: full-screen mode can’t be shared. Switch the game to windowed (or borderless window) mode.':
    'Hình ảnh game bị đen hoặc đứng yên: không chia sẻ được chế độ toàn màn hình. Hãy chuyển game sang chế độ cửa sổ (hoặc cửa sổ không viền).',
  'Share my EXP with the party': 'Chia sẻ EXP với tổ đội',
  'Share your EXP with the party': 'Chia sẻ EXP của bạn với tổ đội',
  'The overlay reads the EXP number off your game and shows your EXP/hr to the party.':
    'Overlay đọc số EXP trong game của bạn và cho tổ đội thấy EXP/giờ của bạn.',
  'Nothing was shared. Try again and pick the game window.':
    'Chưa chia sẻ gì. Thử lại và chọn cửa sổ game.',
  'Share my EXP': 'Chia sẻ EXP',
  '🔒 Nobody sees your screen. The overlay only shares your level and EXP %.':
    '🔒 Không ai thấy màn hình của bạn. Overlay chỉ chia sẻ cấp và % EXP.',
  'Next, your browser asks what to share: pick the game window.':
    'Tiếp theo, trình duyệt hỏi bạn muốn chia sẻ gì: hãy chọn cửa sổ game.',
  'Not now': 'Để sau',
  'Pick the game window in your browser’s box…':
    'Chọn cửa sổ game trong hộp của trình duyệt…',
  'The game window closed.': 'Cửa sổ game đã đóng.',
  'Share it again': 'Chia sẻ lại',
  'Finding your EXP bar…': 'Đang tìm thanh EXP…',
  'Looking for your EXP bar…': 'Đang tìm thanh EXP…',
  'Looking for your EXP bar… (game minimized or covered?)':
    'Đang tìm thanh EXP… (game bị thu nhỏ hoặc bị che?)',
  'Your session': 'Phiên của bạn',
  'last 10 min': '10 phút qua',
  'best 10 min': '10 phút tốt nhất',
  'this session': 'phiên này',
  'Stop sharing': 'Dừng chia sẻ',
  'EXP gained': 'EXP đã nhận',
  'in the party': 'trong tổ đội',
  average: 'trung bình',
  'Paused · game not visible': 'Tạm dừng · không thấy game',
  'measuring…': 'đang đo…',
  'measuring… (about a minute)': 'đang đo… (khoảng một phút)',
  '★ Lv up': '★ Lên cấp',
  'Nice session': 'Phiên luyện tốt lắm',
  // Common
  'partyquest.gg': 'partyquest.gg',
  'Keep on top of the game': 'Luôn nằm trên game',
  'Off: an ordinary window. Alt+Tab to it, and it goes behind the game.':
    'Tắt: cửa sổ bình thường. Alt+Tab để chuyển qua lại, nó sẽ nằm sau game.',
  'Turn off to make it an ordinary window you can Alt+Tab to.':
    'Tắt để thành cửa sổ bình thường, chuyển bằng Alt+Tab.',
  'Hang out, train together.': 'Tụ tập, cùng luyện cấp.',
  'Loading…': 'Đang tải…',
  Cancel: 'Hủy',
  Done: 'Xong',
  Save: 'Lưu',
  Close: 'Đóng',
  OK: 'OK',
  Back: 'Quay lại',
  Skip: 'Bỏ qua',
  Next: 'Tiếp',
  Show: 'Hiện',
  Hide: 'Ẩn',
  More: 'Thêm',
  Settings: 'Cài đặt',
  Undo: 'Hoàn tác',
  Undone: 'Đã hoàn tác',
  Admin: 'Quản trị',
  Open: 'Mở',
  Paused: 'Tạm dừng',
  Closed: 'Đã đóng',
  'Any spot': 'Vị trí bất kỳ',
  Any: 'Bất kỳ',
  You: 'Bạn',
  leader: 'đội trưởng',
  'co-leader': 'phó đội trưởng',
  Leader: 'Đội trưởng',
  'Co-leader': 'Phó đội trưởng',
  fill: 'lấp chỗ',
  Fill: 'Lấp chỗ',
  Party: 'Tổ đội',
  'The overlay is popped out on top of your other windows. Close it to bring it back to this tab.':
    'Overlay đang nổi trên các cửa sổ khác. Đóng nó để đưa về lại tab này.',
  'No open queues': 'Không có hàng chờ nào đang mở',
  Queue: 'Hàng chờ',
  'Party spots from the preset:': 'Các vị trí tổ đội từ mẫu:',
  '. You can change them after opening.': '. Bạn có thể đổi sau khi mở.',
  'Your place in the party': 'Chỗ của bạn trong tổ đội',
  'Click a name to copy': 'Bấm tên để sao chép',
  '/w Name (whisper)': '/w Tên (nhắn mật)',
  '/invite Name (party invite)': '/invite Tên (mời vào tổ đội)',
  'Copy /invite': 'Sao chép /invite',
  'Copy /w': 'Sao chép /w',
  'Expand overlay': 'Mở rộng overlay',
  'Collapse overlay': 'Thu nhỏ overlay',
  'Collapse to a small bar': 'Thu nhỏ thành một thanh',
  'Not in line': 'Chưa vào hàng',
  'You’re called!': 'Bạn được gọi!',
  'Lost their spot while away: back at the front of the line':
    'Mất chỗ khi vắng mặt: quay lại đầu hàng',
  'Reconnecting… you’re still signed in.':
    'Đang kết nối lại… bạn vẫn đang đăng nhập.',
  'Which character?': 'Chọn nhân vật nào?',
  'You have more than one character on this browser.':
    'Bạn có nhiều hơn một nhân vật trên trình duyệt này.',
  'New character': 'Nhân vật mới',
  'signed in': 'đang đăng nhập',
  'Use a different key': 'Dùng khóa khác',
  'Switch character': 'Đổi nhân vật',
  'Couldn’t switch. Sign in with that character’s key.':
    'Không đổi được. Hãy đăng nhập bằng khóa của nhân vật đó.',
  'How it works': 'Cách sử dụng',
  'Player guide': 'Hướng dẫn người chơi',
  'Party leader guide': 'Hướng dẫn đội trưởng',
  'Open full size': 'Mở kích thước đầy đủ',
  'New here?': 'Mới đến?',
  'New here? ': 'Mới đến? ',
  Guide: 'Hướng dẫn',
  'How it works (opens the guide)': 'Cách sử dụng (mở hướng dẫn)',
  'How it works: player and party leader guides':
    'Cách sử dụng: hướng dẫn người chơi và đội trưởng',
  'Player guide: 8 steps with screenshots of the overlay':
    'Hướng dẫn người chơi: 8 bước kèm ảnh chụp overlay',
  'Party leader guide: 8 steps with screenshots of the overlay':
    'Hướng dẫn đội trưởng: 8 bước kèm ảnh chụp overlay',
  'Resume queue': 'Mở lại hàng chờ',
  ' Everyone in it was told.': ' Mọi người trong hàng đã được báo.',
  'Find or start another queue': 'Tìm hoặc tạo hàng chờ khác',
  "On Discord: the bot DMs them when they're called":
    'Trên Discord: bot sẽ nhắn riêng khi họ được gọi',
  'That sign-in link has expired or was already used. In Discord, use /status to get a new one.':
    'Link đăng nhập đã hết hạn hoặc đã được dùng. Trong Discord, dùng /status để lấy link mới.',
  'Ping from the leader': 'Đội trưởng đang gọi',
  'Leader pinged you': 'Đội trưởng gọi bạn',
  'Link Discord': 'Liên kết Discord',
  'In your Discord server, type:': 'Trong server Discord của bạn, gõ:',
  'Copied. Paste it in Discord.': 'Đã sao chép. Dán vào Discord.',
  'Works for 10 minutes. After that, the bot knows this character is you and DMs you when you’re called.':
    'Dùng được trong 10 phút. Sau đó bot sẽ nhận ra nhân vật này là bạn và nhắn riêng khi bạn được gọi.',
  'Discord linked ✓ The bot DMs you when you’re called.':
    'Đã liên kết Discord ✓ Bot sẽ nhắn riêng khi bạn được gọi.',
  'Sign in with Discord': 'Đăng nhập bằng Discord',
  'Off spot': 'Rời vị trí',
  'Stays in the party and keeps leading; frees this spot':
    'Vẫn trong tổ đội và vẫn điều hành; để trống vị trí này',
  'Leaves the party and keeps leading; frees this spot':
    'Rời tổ đội nhưng vẫn điều hành; để trống vị trí này',
  Leaders: 'Đội trưởng',
  'run the queue': 'điều hành hàng chờ',
  'running the queue': 'đang điều hành hàng chờ',
  hrs: 'giờ',
  Set: 'Đặt',
  'Training time in hours': 'Thời gian luyện (giờ)',
  'Add 15 minutes': 'Thêm 15 phút',
  'Add 30 minutes': 'Thêm 30 phút',
  'Add an hour': 'Thêm 1 giờ',
  'Waiting line': 'Hàng chờ',
  'Drag up or down to reorder, or onto a spot to seat or swap them in.':
    'Kéo lên hoặc xuống để sắp xếp, hoặc kéo vào một vị trí để xếp chỗ hoặc đổi người.',
  'Tip: click a name to copy “/w Name” for a whisper.':
    'Mẹo: bấm vào tên để sao chép “/w Tên” và nhắn mật.',
  'Waiting line · drag to reorder': 'Hàng chờ · kéo để sắp xếp',
  'Nobody waiting.': 'Không ai đang chờ.',
  'Nobody waiting. Ping subscribers to fill an open spot.':
    'Không ai đang chờ. Gửi thông báo cho người theo dõi để lấp chỗ trống.',
  'in line': 'trong hàng',
  'up next': 'kế tiếp',
  'on the way': 'đang tới',
  Late: 'Trễ',
  'set time': 'đặt giờ',
  'Not connected. Try again in a moment.': 'Mất kết nối. Thử lại sau giây lát.',
  'Can’t reach the server.': 'Không kết nối được máy chủ.',
  'Connection lost. This may be out of date; reconnecting…':
    'Mất kết nối. Thông tin có thể cũ; đang kết nối lại…',
  'May be out of date · reconnecting…': 'Có thể đã cũ · đang kết nối lại…',
  overlay: 'overlay',
  app: 'app',
  offline: 'ngoại tuyến',
  'not on app': 'không dùng app',
  'no app': 'không app',
  'Has the overlay open on this queue': 'Đang mở overlay ở hàng chờ này',
  'Has the site open, so they get alerts, but not the overlay':
    'Đang mở trang web nên vẫn nhận thông báo, nhưng không mở overlay',
  'Nothing open right now: they won’t see alerts. Whisper them in game.':
    'Không mở gì cả: họ sẽ không thấy thông báo. Hãy nhắn mật trong game.',
  'Added by hand: not on the app, so no alerts. Whisper them in game.':
    'Được thêm thủ công: không dùng app nên không có thông báo. Hãy nhắn mật trong game.',
  ' (you)': ' (bạn)',
  '(you)': '(bạn)',
  ' (leader)': ' (đội trưởng)',
  '(away)': '(vắng)',
  ' (away)': ' (vắng)',

  // Sign-in, join, profile
  'sign in': 'đăng nhập',
  'Your code': 'Mã của bạn',
  'New? Use your invite code. After that, the same code (or the key you were given) signs you in.':
    'Người mới? Dùng mã mời của bạn. Sau đó, chính mã này (hoặc khóa bạn được cấp) dùng để đăng nhập.',
  'Sign in with your code': 'Đăng nhập bằng mã của bạn',
  'New? Enter the invite code you were given. After that, the same code is your sign-in key on any device.':
    'Người mới? Nhập mã mời bạn được gửi. Sau đó, chính mã này là khóa đăng nhập của bạn trên mọi thiết bị.',
  Code: 'Mã',
  '8 characters, e.g. K7Q2XMPA': '8 ký tự, ví dụ K7Q2XMPA',
  'Sign in': 'Đăng nhập',
  'Sign out': 'Đăng xuất',
  'Keep your code private: anyone with it can sign in as you. Lost it? Ask an admin for a new one.':
    'Giữ kín mã của bạn: ai có mã đều đăng nhập được bằng tài khoản của bạn. Mất mã? Nhờ quản trị viên cấp mã mới.',
  'Welcome back! Sign in with your key.':
    'Chào mừng trở lại! Đăng nhập bằng khóa của bạn.',
  'You’re invited to partyquest.gg': 'Bạn được mời vào partyquest.gg',
  'Join lines for training spots, see your place, and get called, all from a small overlay on top of the game.':
    'Xếp hàng chờ vị trí luyện, xem thứ tự của bạn và được gọi, tất cả từ một overlay nhỏ nằm trên game.',
  'I’m new here: join': 'Tôi là người mới: tham gia',
  'I already have a key': 'Tôi đã có khóa',
  'Already signed up? Use your key; joining again would make a second account.':
    'Đã đăng ký rồi? Hãy dùng khóa của bạn; tham gia lại sẽ tạo tài khoản thứ hai.',
  'Join with this invite': 'Tham gia bằng lời mời này',
  'Your sign-in key': 'Khóa đăng nhập của bạn',
  'Copy key': 'Sao chép khóa',
  Copied: 'Đã sao chép',
  'I’ve saved it': 'Tôi đã lưu',
  'Set up your profile': 'Thiết lập hồ sơ',
  'Your profile': 'Hồ sơ của bạn',
  'Welcome! Step 1 of 2': 'Chào mừng! Bước 1/2',
  'Use your in-game name so leaders can find you.':
    'Dùng tên trong game để đội trưởng tìm được bạn.',
  'Changes apply to queues you join from now on.':
    'Thay đổi áp dụng cho các hàng chờ bạn tham gia từ giờ.',
  IGN: 'Tên nhân vật (IGN)',
  'As in game: 2–12 letters or digits': 'Như trong game: 2–12 chữ cái hoặc số',
  'Guild (optional)': 'Bang hội (không bắt buộc)',
  'Shown next to your name': 'Hiển thị cạnh tên của bạn',
  'Save and continue': 'Lưu và tiếp tục',
  'Profile saved.': 'Đã lưu hồ sơ.',
  'Show the getting-started guide': 'Xem lại hướng dẫn bắt đầu',
  'New key': 'Khóa mới',
  'Make a new sign-in key': 'Tạo khóa đăng nhập mới',
  'Make a new sign-in key? Your current key will stop working.':
    'Tạo khóa đăng nhập mới? Khóa hiện tại sẽ không dùng được nữa.',
  'Welcome! One quick step': 'Chào mừng! Một bước nhanh',
  'Save and find a queue': 'Lưu và tìm hàng chờ',
  'Already have a key?': 'Đã có khóa?',
  'Sign in with it': 'Đăng nhập bằng khóa',
  'instead.': 'thay vào đó.',

  // Home and top bar
  'Open overlay': 'Mở overlay',
  'Overlay open': 'Overlay đang mở',
  'Play from the overlay': 'Chơi bằng overlay',
  'A small window that stays on top of the game. Join queues, see your place in line, get called and run your party without alt-tabbing.':
    'Một cửa sổ nhỏ luôn nằm trên game. Vào hàng chờ, xem thứ tự, được gọi và điều hành tổ đội mà không cần alt-tab.',
  'Play the game in windowed or borderless mode.':
    'Hãy chơi game ở chế độ cửa sổ hoặc không viền.',
  'The overlay is open': 'Overlay đang mở',
  'Show the overlay': 'Hiện overlay',
  'Join a queue, see your place and get called from the small window on top of the game. You can minimize this tab.':
    'Vào hàng chờ, xem thứ tự và được gọi từ cửa sổ nhỏ trên game. Bạn có thể thu nhỏ tab này.',
  'Can’t use the overlay?': 'Không dùng được overlay?',
  'Browse queues in the browser': 'Xem hàng chờ trên trình duyệt',
  'open your queue here': 'mở hàng chờ của bạn tại đây',
  'You’re in a queue:': 'Bạn đang ở hàng chờ:',
  'You’re in a queue.': 'Bạn đang ở một hàng chờ.',
  'For it to stay on top of the game, open this site in':
    'Để luôn nằm trên game, hãy mở trang này bằng',
  'Chrome or Edge': 'Chrome hoặc Edge',
  'on your gaming PC.': 'trên máy chơi game.',
  'Join queues, see your place and get called in a small window that stays on top of the game':
    'Vào hàng chờ, xem thứ tự và được gọi trong một cửa sổ nhỏ nằm trên game',
  'Keep this on top of the game': 'Giữ cửa sổ này trên game',
  'Run your party from the overlay: call, seat and drag players without leaving the game.':
    'Điều hành tổ đội từ overlay: gọi, xếp chỗ và kéo người chơi mà không rời game.',
  'The overlay shows your place and alerts you when you’re called.':
    'Overlay hiện thứ tự của bạn và báo khi bạn được gọi.',

  // Lobby
  'Open queues': 'Hàng chờ đang mở',
  All: 'Tất cả',
  'Has open spot': 'Còn chỗ trống',
  Subscribed: 'Đang theo dõi',
  'Search map, channel or leader': 'Tìm bản đồ, kênh hoặc đội trưởng',
  Join: 'Vào',
  'Hold a spot?': 'Giữ một vị trí?',
  'Pick a map and channel. Party spots come from the map’s preset.':
    'Chọn bản đồ và kênh. Các vị trí lấy theo mẫu của bản đồ.',
  'New queue': 'Hàng chờ mới',
  'You get a ping when these leaders need someone to fill a spot.':
    'Bạn nhận thông báo khi các đội trưởng này cần người lấp chỗ.',
  'Tap the bell on a queue to follow it without joining.':
    'Bấm chuông ở một hàng chờ để theo dõi mà không cần vào.',
  Stop: 'Dừng',
  'The list updates live. Queues with no activity for 2 hours drop off.':
    'Danh sách tự cập nhật. Hàng chờ không hoạt động 2 giờ sẽ biến mất.',
  'No queues match.': 'Không có hàng chờ phù hợp.',
  'No open queues yet. Open one!': 'Chưa có hàng chờ nào. Hãy mở một hàng!',
  'Joins the line and opens the overlay on top of the game':
    'Vào hàng và mở overlay trên game',
  'Not in a queue': 'Chưa vào hàng chờ',
  'Choose a different spot type': 'Chọn loại vị trí khác',
  'Queue for:': 'Xếp hàng cho:',
  'Subscribe for fill pings': 'Theo dõi để nhận thông báo lấp chỗ',
  Unsubscribe: 'Bỏ theo dõi',

  // New queue / edit queue
  Map: 'Bản đồ',
  Channel: 'Kênh',
  'Open queue': 'Mở hàng chờ',
  'Rules note (optional)': 'Ghi chú luật (không bắt buộc)',
  'e.g. no leech, rotate every 30 min':
    'ví dụ: không leech, đổi người mỗi 30 phút',
  'I’m training in one of the spots': 'Tôi luyện ở một trong các vị trí',
  'I’m in the party but not in a spot':
    'Tôi ở trong tổ đội nhưng không chiếm vị trí',
  '(e.g. buffing)': '(ví dụ: buff)',
  'I’m just running the queue, not in the party':
    'Tôi chỉ điều hành hàng chờ, không ở trong tổ đội',
  'Queue settings': 'Cài đặt hàng chờ',
  'Queue settings…': 'Cài đặt hàng chờ…',
  'Call grace (minutes)': 'Thời gian chờ đến (phút)',
  'Guild spot limit on this channel': 'Giới hạn vị trí mỗi bang hội ở kênh này',
  'One spot per guild': 'Một vị trí mỗi bang hội',
  'Two spots per guild': 'Hai vị trí mỗi bang hội',
  'Three spots per guild': 'Ba vị trí mỗi bang hội',
  'No limit': 'Không giới hạn',
  'Join partyquest.gg': 'Vào partyquest.gg',
  'Just your IGN. Nothing to remember.': 'Chỉ cần IGN. Không cần nhớ gì.',
  Start: 'Bắt đầu',
  'Have a code or key?': 'Có mã hoặc khóa?',
  'Your in-game name: 2–12 letters or digits':
    'Tên trong game: 2–12 chữ cái hoặc số',
  'That IGN signs in with Discord. Use Sign in with Discord.':
    'IGN này đăng nhập bằng Discord. Hãy dùng Đăng nhập bằng Discord.',
  'Sign-up is closed right now. Ask an admin for an invite code.':
    'Hiện đã đóng đăng ký. Hãy xin quản trị viên mã mời.',
  'Open sign-up': 'Mở đăng ký',
  'Your planned time is up': 'Đã hết thời gian dự kiến',
  'Still training? Or tap I’m done and the next player gets your spot.':
    'Vẫn luyện tiếp? Hoặc bấm Tôi xong và người tiếp theo sẽ nhận vị trí.',
  '+1h, still training': '+1 giờ, vẫn luyện',
  'I’m done': 'Tôi xong',
  'I’m done (give up my spot)': 'Tôi xong (nhường vị trí)',
  'Your planned time is up.': 'Đã hết thời gian dự kiến.',
  'Leave the party: your spot goes to the next player':
    'Rời nhóm: vị trí của bạn sẽ dành cho người tiếp theo',
  'Call players automatically': 'Tự động gọi người chơi',
  'When a spot opens, the next player is called without a click':
    'Khi có vị trí trống, người tiếp theo được gọi mà không cần bấm',
  OPEN: 'TRỐNG',
  'Nobody in line wants it': 'Không ai trong hàng muốn vị trí này',
  'Ping for fill anyway': 'Vẫn gọi lấp chỗ',
  'Reserve for guild…': 'Giữ cho bang hội…',
  'Move to front': 'Lên đầu hàng',
  'Remove from line': 'Xóa khỏi hàng',
  'On the way': 'Đang tới',
  'Use Discord, or the code you were given.':
    'Dùng Discord, hoặc mã bạn được cấp.',
  'Your old account gives up the name.': 'Tài khoản cũ sẽ mất tên này.',
  'Easiest: no code needed if you’re in our Discord server, and it works on every device.':
    'Dễ nhất: không cần mã nếu bạn ở trong server Discord của chúng tôi, và dùng được trên mọi thiết bị.',
  'That IGN is already on another account.':
    'IGN này đã thuộc một tài khoản khác.',
  'That IGN belongs to an admin account. Ask an admin.':
    'IGN này thuộc tài khoản quản trị. Hãy hỏi quản trị viên.',
  'That IGN is in a queue right now on another account. Try again once it leaves the queue, or ask the leader.':
    'IGN này đang ở trong một hàng chờ trên tài khoản khác. Thử lại khi nó rời hàng, hoặc hỏi đội trưởng.',
  'Your Discord account isn’t in our Discord server. Join the server first, or use an invite code.':
    'Tài khoản Discord của bạn chưa ở trong server của chúng tôi. Hãy vào server trước, hoặc dùng mã mời.',
  'Swap with…': 'Đổi với…',
  'Seated on “On my way”: may not be here yet':
    'Đã xếp khi bấm “Đang tới”: có thể chưa tới',
  'Seated when they tapped “On my way”: they may not be here yet':
    'Đã xếp khi họ bấm “Đang tới”: có thể chưa tới',
  'They never arrived: they’re taken out of the line, and the next player is called':
    'Họ không tới: bị đưa ra khỏi hàng, gọi người tiếp theo',
  'As leader': 'Làm đội trưởng',
  'Join as leader': 'Vào làm đội trưởng',
  'Bring in': 'Đưa vào',
  'Bring in as leader': 'Đưa vào làm phó đội trưởng',
  'Queue as leader': 'Xếp hàng làm đội trưởng',
  'More ways to join': 'Cách vào khác',
  'You’re waiting to lead. The leader brings you in as a co-leader, without a spot.':
    'Bạn đang chờ làm đội trưởng. Đội trưởng sẽ đưa bạn vào làm phó đội trưởng, không chiếm vị trí.',
  'Wait to join the party as a co-leader, without taking a training spot':
    'Chờ vào nhóm làm phó đội trưởng, không chiếm vị trí luyện',
  'Queued to lead: never called to a spot':
    'Xếp hàng làm đội trưởng: không bao giờ được gọi vào vị trí',
  'Choose a different spot type, or queue as leader':
    'Chọn loại vị trí khác, hoặc xếp hàng làm đội trưởng',
  Reserve: 'Giữ chỗ',
  'Remove reserve': 'Bỏ giữ chỗ',
  Guild: 'Bang hội',
  'Guild name': 'Tên bang hội',
  Ping: 'Gọi',
  'Reserve this spot for a guild': 'Giữ vị trí này cho một bang hội',
  'Party spots': 'Các vị trí',
  'Add spot': 'Thêm vị trí',
  'Remove spot': 'Xóa vị trí',
  'Reserved for': 'Dành cho',
  'Any guild': 'Bang hội bất kỳ',
  'Guild first': 'Ưu tiên bang hội',
  'No guild': 'Không',
  'Auto-call': 'Tự động gọi',
  'When a spot frees up, call the next player without a click':
    'Khi có chỗ trống, tự gọi người kế tiếp mà không cần bấm',
  'Auto-seat': 'Tự động xếp chỗ',
  'Seat a called player as soon as they tap “On my way”, without pressing Seat':
    'Xếp chỗ cho người được gọi ngay khi họ bấm “Đang tới”, không cần bấm Xếp chỗ',
  '(seat called players as soon as they tap “On my way”)':
    '(xếp chỗ ngay khi người được gọi bấm “Đang tới”)',
  'Rules note': 'Ghi chú luật',
  Rules: 'Luật',
  'No rules note.': 'Không có ghi chú luật.',
  'Pause (no new joins)': 'Tạm dừng (không nhận người mới)',
  Resume: 'Tiếp tục',
  'Close queue': 'Đóng hàng chờ',
  'Close the queue? Everyone in it is told.':
    'Đóng hàng chờ? Mọi người trong hàng sẽ được báo.',
  'Queue actions': 'Thao tác hàng chờ',
  'Back to home': 'Về trang chủ',
  'This queue is closed.': 'Hàng chờ này đã đóng.',
  'This queue no longer exists.': 'Hàng chờ này không còn nữa.',
  'Loading queue…': 'Đang tải hàng chờ…',
  'Loading your queue…': 'Đang tải hàng chờ của bạn…',
  Activity: 'Hoạt động',

  // Leader controls
  'Call next': 'Gọi người kế',
  'Add player': 'Thêm người chơi',
  'Ping for fill': 'Gọi người lấp chỗ',
  '+ Random': '+ Người ngoài',
  Random: 'Người ngoài',
  'Someone not from the queue is in this spot':
    'Có người không thuộc hàng chờ ở vị trí này',
  'Cancel ping': 'Hủy thông báo',
  'Call next, or ping the line and subscribers':
    'Gọi người kế, hoặc thông báo cho hàng chờ và người theo dõi',
  Seat: 'Xếp chỗ',
  'No-show': 'Không đến',
  'Seat in another spot…': 'Xếp vào vị trí khác…',
  'Copy name': 'Sao chép tên',
  'Copy the name to whisper them': 'Sao chép tên để nhắn mật',
  Keep: 'Giữ lại',
  Release: 'Thả',
  'Back now': 'Quay lại ngay',
  'Step out': 'Rời vị trí',
  'Step out of my spot': 'Rời vị trí của tôi',
  'Stay in the party but free this spot':
    'Ở lại tổ đội nhưng nhường vị trí này',
  'Stay in the party but free this spot for the queue':
    'Ở lại tổ đội nhưng nhường vị trí này cho hàng chờ',
  'Take a spot…': 'Chọn vị trí…',
  'Take a spot': 'Chọn vị trí',
  'No free spot': 'Không còn chỗ trống',
  Out: 'Rời tổ đội',
  'Out of party': 'Rời tổ đội',
  'Join party': 'Vào tổ đội',
  'Into the party without a spot': 'Vào tổ đội mà không chiếm vị trí',
  'Out of the party; still runs the queue':
    'Rời tổ đội; vẫn điều hành hàng chờ',
  'Stop co-leading': 'Thôi làm phó đội trưởng',
  'Stop co-lead': 'Thôi làm phó',
  'Make leader': 'Chuyển đội trưởng',
  'Make co-leader': 'Đặt làm phó đội trưởng',
  'runs the queue': 'điều hành hàng chờ',
  'not in the party': 'không ở trong tổ đội',
  'in the party, no spot': 'trong tổ đội, không chiếm vị trí',
  'In the party without a spot': 'Trong tổ đội, không chiếm vị trí',
  'Not in the party': 'Không ở trong tổ đội',
  'Cover: someone fills this spot for a while':
    'Thay thế tạm: có người giữ vị trí này một lúc',
  'Swap out for someone (or drag someone from the line onto this row)':
    'Đổi với người khác (hoặc kéo người từ hàng chờ vào dòng này)',
  'Remove from party and call next (undo for 5 seconds)':
    'Mời ra khỏi tổ đội và gọi người kế (hoàn tác trong 5 giây)',
  'Set or extend the expected training time':
    'Đặt hoặc gia hạn thời gian luyện dự kiến',
  'Training time:': 'Thời gian luyện:',
  Clear: 'Xóa',
  'Someone else…': 'Người khác…',
  'Drag onto another spot to move or swap':
    'Kéo sang vị trí khác để di chuyển hoặc đổi chỗ',
  'Drag up or down to reorder': 'Kéo lên hoặc xuống để sắp xếp',
  'Drag to reorder': 'Kéo để sắp xếp',
  'Free this spot': 'Nhường vị trí này',
  'Drag someone from the waiting line onto an open spot to seat them, or onto a player to swap them out. Drag a seated player onto another spot to move them, or onto someone to swap.':
    'Kéo người từ hàng chờ vào vị trí trống để xếp chỗ, hoặc thả lên một người chơi để đổi người. Kéo người đang ở vị trí sang vị trí khác để di chuyển, hoặc thả lên người khác để đổi chỗ.',
  'Calls the next player and copies their name to whisper':
    'Gọi người kế và sao chép tên để nhắn mật',
  'Waiting · estimated time to a spot': 'Đã chờ · thời gian dự kiến đến lượt',
  'Who can see alerts: overlay open, site open, or nothing open':
    'Ai thấy được thông báo: mở overlay, mở trang web, hoặc không mở gì',
  'Hide this tip': 'Ẩn gợi ý này',
  'Pop out': 'Bật ra',
  'Expanded view': 'Chế độ mở rộng',
  'Compact view': 'Chế độ thu gọn',
  'To keep this on top of the game, open it in Chrome or Edge, or use the desktop app.':
    'Để giữ cửa sổ này trên game, hãy mở bằng Chrome hoặc Edge, hoặc dùng ứng dụng máy tính.',

  // Add player
  'Add a player': 'Thêm người chơi',
  'Put them in': 'Xếp vào',
  'End of the waiting line': 'Cuối hàng chờ',
  'Spot they want': 'Vị trí họ muốn',
  'Type a name; registered players show below':
    'Nhập tên; người chơi đã đăng ký sẽ hiện bên dưới',
  'Not registered: added as a new player (no alerts; whisper them in game)':
    'Chưa đăng ký: thêm như người chơi mới (không có thông báo; hãy nhắn mật trong game)',
  'Co-leader · in the party (no spot)':
    'Phó đội trưởng · trong tổ đội (không chiếm vị trí)',
  'Co-leader · not in the party': 'Phó đội trưởng · không ở trong tổ đội',
  'Registered players': 'Người chơi đã đăng ký',
  'already in this queue': 'đã ở trong hàng chờ này',
  Add: 'Thêm',

  // Cover, ping, remove dialogs
  'For how long': 'Trong bao lâu',
  'Who’s covering': 'Ai thay thế',
  'Someone not in the queue': 'Người không thuộc hàng chờ',
  'Their IGN': 'Tên nhân vật của họ',
  'Start cover': 'Bắt đầu thay thế',
  'They go back to the front of the line when the cover ends.':
    'Họ sẽ quay lại đầu hàng chờ khi hết thời gian thay thế.',
  'Send ping': 'Gửi thông báo',
  'Send to': 'Gửi đến',
  'The line and subscribers': 'Hàng chờ và người theo dõi',
  'The line': 'Hàng chờ',
  Subscribers: 'Người theo dõi',
  'The first to accept is called to this spot with the normal grace timer. The ping lasts 2 minutes.':
    'Người nhận đầu tiên sẽ được gọi vào vị trí này với thời gian chờ bình thường. Thông báo kéo dài 2 phút.',
  Reason: 'Lý do',
  'Finished training; leaves the queue': 'Luyện xong; rời hàng chờ',
  'Swap out': 'Đổi ra',
  'Back to the end of the line': 'Về cuối hàng chờ',
  Remove: 'Mời ra',
  'Kicked; noted in the activity log': 'Bị mời ra; ghi vào nhật ký hoạt động',
  'Remove only': 'Chỉ mời ra',
  'Remove, ping fill': 'Mời ra, gọi lấp chỗ',
  'Remove, call next': 'Mời ra, gọi người kế',
  Swap: 'Đổi',
  Cover: 'Thay thế tạm',
  'Cover…': 'Thay thế tạm…',
  Time: 'Thời gian',

  // Players
  'Your place in line': 'Thứ tự của bạn',
  'We’ll alert you here and in the overlay when you’re called.':
    'Chúng tôi sẽ báo ở đây và trong overlay khi bạn được gọi.',
  Leave: 'Rời đi',
  'Leave line': 'Rời hàng',
  'Leave party': 'Rời tổ đội',
  'In the party': 'Trong tổ đội',
  'Join the line': 'Vào hàng',
  'Spot you want': 'Vị trí bạn muốn',
  'Waiting for': 'Đang chờ',
  'Planned training time, minutes (optional)':
    'Thời gian luyện dự kiến, phút (không bắt buộc)',
  'Claim my place': 'Nhận chỗ của tôi',
  'You’re up': 'Đến lượt bạn',
  'On my way': 'Đang tới',
  'On my way ✓': 'Đang tới ✓',
  'Copy leader’s name': 'Sao chép tên đội trưởng',
  'Spot open · fill needed': 'Có chỗ trống · cần người lấp',
  Accept: 'Nhận',
  Pass: 'Bỏ qua',
  'Show party and line': 'Hiện tổ đội và hàng chờ',
  'Away · your spot is covered': 'Vắng mặt · có người giữ chỗ cho bạn',
  'Covering a spot': 'Đang giữ chỗ giúp',
  'You’re #1 in line: you’re next!': 'Bạn đứng #1: sắp đến lượt bạn!',
  'Subscribe instead (fill pings)': 'Chỉ theo dõi (nhận thông báo lấp chỗ)',
  'Subscribed to fill pings': 'Đang theo dõi thông báo lấp chỗ',
  'You’re in another queue.': 'Bạn đang ở hàng chờ khác.',
  'Open it': 'Mở hàng đó',

  // Overlay settings
  'Overlay settings': 'Cài đặt overlay',
  'Sound on alerts': 'Âm thanh khi có thông báo',
  'Show keyboard shortcut labels on buttons': 'Hiện phím tắt trên nút',
  '(N call next · S seat · X no-show · P ping · A add)':
    '(N gọi người kế · S xếp chỗ · X không đến · P gọi lấp chỗ · A thêm)',
  Language: 'Ngôn ngữ',
  'Use the game in windowed or borderless mode; no overlay can draw over exclusive fullscreen. The overlay never reads or touches the game.':
    'Hãy chơi game ở chế độ cửa sổ hoặc không viền; không overlay nào hiện được trên chế độ toàn màn hình độc quyền. Overlay không đọc hay can thiệp vào game.',

  // Guide
  'Getting started': 'Bắt đầu',
  'Turn on alerts': 'Bật thông báo',
  'Allow notifications': 'Cho phép thông báo',
  'Notifications on ✓': 'Đã bật thông báo ✓',
  'Play test sound': 'Phát âm thanh thử',
  'Join or subscribe': 'Vào hàng hoặc theo dõi',
  'Open the overlay': 'Mở overlay',
  'Got it': 'Đã hiểu',
  'Let’s go': 'Bắt đầu thôi',
  'So you don’t miss your turn while you’re training somewhere else, the app plays a sound and shows a notification when you’re called or a spot needs filling.':
    'Để bạn không lỡ lượt khi đang luyện ở chỗ khác, app sẽ phát âm thanh và hiện thông báo khi bạn được gọi hoặc có chỗ cần lấp.',
  'Notifications are blocked for this site. You can allow them from the lock icon in the address bar.':
    'Trang này đang bị chặn thông báo. Bạn có thể cho phép từ biểu tượng ổ khóa trên thanh địa chỉ.',
  'This browser doesn’t support notifications; you’ll still hear the sound.':
    'Trình duyệt này không hỗ trợ thông báo; bạn vẫn sẽ nghe âm thanh.',
};

// Patterns for text with names, numbers or times in it. Tried in order on the whole text, then
// on each " · " part.
const VIETNAMESE_PATTERNS: Array<[RegExp, string]> = [
  [/^You reached Lv (\d+)!$/, 'Bạn đã lên cấp $1!'],
  [/^(.+) reached Lv (\d+)!$/, '$1 đã lên cấp $2!'],
  [
    /^Copied “gz (.+)!” — paste it in game chat\.$/,
    'Đã chép “gz $1!” — dán vào khung chat trong game.',
  ],
  [
    /^You’re in (.+) · Ch (\d+) \(you lead it\)\.$/,
    'Bạn đang ở $1 · Kênh $2 (bạn là đội trưởng).',
  ],
  [/^You’re in (.+) · Ch (\d+)\.$/, 'Bạn đang ở $1 · Kênh $2.'],
  [
    /^You still lead (.+)\. Close it first to open a new one\.$/,
    'Bạn vẫn đang dẫn $1. Hãy đóng nó trước khi mở hàng mới.',
  ],
  [
    /^You’re still in (.+)\. Leave it first to open a new one\.$/,
    'Bạn vẫn đang ở $1. Hãy rời nó trước khi mở hàng mới.',
  ],
  [/^ · Lv (\d+) in (.+)$/, ' · Cấp $1 sau $2'],
  [/^to Lv (\d+)$/, 'đến cấp $1'],
  [/^in (\d+[hmd].*)$/, 'trong $1'],
  [/^−([\d.]+)% died$/, '−$1% do chết'],
  [/^(.+) EXP\/hr together$/, '$1 EXP/giờ cả tổ đội'],
  [/^Nice session, (.+)$/, 'Phiên luyện tốt lắm, $1'],
  [
    /^✓ Found your EXP bar · Lv (\d+) · (.+)\. Sharing with the party\.$/,
    '✓ Đã tìm thấy thanh EXP · Cấp $1 · $2. Đang chia sẻ với tổ đội.',
  ],
  [/^★ (.+) reached Lv (\d+)!$/, '★ $1 đã lên cấp $2!'],
  [/^Welcome, (.+)!$/, 'Chào mừng, $1!'],
  [/^Getting started · (\d+) of (\d+)$/, 'Bắt đầu · $1/$2'],
  [/^(\d+) in$/, '$1 trong tổ đội'],
  [/^(\d+) called$/, '$1 đã gọi'],
  [/^(\d+) open$/, '$1 trống'],
  [/^(\d+) waiting$/, '$1 đang chờ'],
  [/^(\d+) waiting for it$/, '$1 đang chờ vị trí này'],
  [/^(\d+) subscribed$/, '$1 theo dõi'],
  [/^(\d+) offline$/, '$1 ngoại tuyến'],
  [/^(\d+) on overlay$/, '$1 dùng overlay'],
  [/^(\d+) on app$/, '$1 mở app'],
  [/^(\d+) using the overlay$/, '$1 dùng overlay'],
  [
    /^(\d+) in, (\d+) called, (\d+) open$/,
    '$1 trong tổ đội, $2 đã gọi, $3 trống',
  ],
  [/^Party · (.+)$/, 'Tổ đội · $1'],
  [/^(\d+)\/(\d+) spots filled$/, '$1/$2 vị trí đã có người'],
  [/^Led by (.+)$/, 'Đội trưởng: $1'],
  [/^(\d+) open queues? right now$/, '$1 hàng chờ đang mở'],
  [/^(\d+) open$/, '$1 đang mở'],
  [/^(\d+) open$/, '$1 đang mở'],
  [/^Ch (\d+) · (.+)$/, 'Kênh $1 · $2'],
  [/^(.+) · (\d+)\/(\d+) · (\d+) waiting$/, '$1 · $2/$3 · $4 đang chờ'],
  [
    /^Open · (\d+) waiting for it · (\d+) subscribed$/,
    'Mở · $1 đang chờ vị trí này · $2 theo dõi',
  ],
  [/^Open · fill ping out · (.+)$/, 'Mở · đang gọi người lấp chỗ · $1'],
  [/^ · up next$/, ' · kế tiếp'],
  [/^ · up (~?)in (.+)$/, ' · đến lượt $1sau $2'],
  [/^Click to copy “(.+)”$/, 'Bấm để sao chép “$1”'],
  [/^Whisper: copy “(.+)”$/, 'Nhắn mật: sao chép “$1”'],
  [/^Party invite: copy “(.+)”$/, 'Mời vào tổ đội: sao chép “$1”'],
  [
    /^Copy “\/invite (.+)” to invite to the party$/,
    'Sao chép “/invite $1” để mời vào tổ đội',
  ],
  [/^Copy “\/w (.+)” to whisper them$/, 'Sao chép “/w $1” để nhắn mật'],
  [
    /^Copy “\/invite (.+)” to invite them to the party$/,
    'Sao chép “/invite $1” để mời vào tổ đội',
  ],
  [/^\(shortcut: (.+)\)$/, '(phím tắt: $1)'],
  [/^Open · (\d+) waiting$/, 'Mở · $1 đang chờ'],
  [/^Next: (.+) · (\d+) waiting$/, 'Tiếp theo: $1 · $2 đang chờ'],
  [/^Call next · (.+) → (.+)$/, 'Gọi tiếp · $1 → $2'],
  [/^Call (\S+)$/, 'Gọi $1'],
  [/^Ping (\S+)$/, 'Gọi $1'],
  [/^(\d+) OPEN$/, '$1 TRỐNG'],
  [/^Fill ping out · (.+)$/, 'Đang gọi lấp chỗ · $1'],
  [/^Removed (.+) from the line$/, 'Đã xóa $1 khỏi hàng'],
  [/^Reserved for (.+)…$/, 'Đang giữ cho $1…'],
  [
    /^(.+) marked no-show and taken out of the line$/,
    '$1 không tới, đã đưa ra khỏi hàng',
  ],
  [
    /^You missed your turn in Ch (\d+), so you were taken out of the line\. Rejoin any time\.$/,
    'Bạn đã lỡ lượt ở Kênh $1 nên đã bị đưa ra khỏi hàng. Có thể vào lại bất cứ lúc nào.',
  ],
  [/^(.+) signs in with Discord\.$/, '$1 đăng nhập bằng Discord.'],
  [
    /^(.+) signs in with Discord \(so nobody else can use that name\)\.$/,
    '$1 đăng nhập bằng Discord (để không ai khác dùng được tên này).',
  ],
  [
    /^Is (.+) you, on another device or an earlier invite\?$/,
    '$1 có phải là bạn, trên thiết bị khác hoặc lời mời trước?',
  ],
  [/^Yes, that’s me: use (.+)$/, 'Đúng, là tôi: dùng $1'],
  [
    /^Open · no (.+) waiting · (\d+) in line$/,
    'Mở · không có $1 đang chờ · $2 trong hàng',
  ],
  [/^Open · (\d+) (.+) waiting$/, 'Mở · $1 $2 đang chờ'],
  [/^Open · (.+) called first$/, 'Mở · $1 được gọi trước'],
  [/^(.+) priority$/, 'Ưu tiên $1'],
  [
    /^Reserve (.+) for a guild: its members get called first\. Anyone can still be seated by hand\.$/,
    'Giữ $1 cho một bang hội: thành viên được gọi trước. Vẫn có thể xếp bất kỳ ai bằng tay.',
  ],
  [
    /^(.+) calls? (.+) first, so you may be called sooner\.$/,
    '$1 gọi $2 trước, nên bạn có thể được gọi sớm hơn.',
  ],
  [/^(\d+) open · (\d+) waiting$/, '$1 trống · $2 đang chờ'],
  [/^ · (\d+) called$/, ' · $1 đã gọi'],
  [/^ · (\d+) time up$/, ' · $1 hết giờ'],
  [/^#(\d+) in line(.*)$/, '#$1 trong hàng$2'],
  [/^already here: called$/, 'đã ở đây: đã được gọi'],
  [/^already here: #(\d+) in line$/, 'đã ở đây: #$1 trong hàng'],
  [/^already here: (.+)$/, 'đã ở đây: $1'],
  [/^in the party · (.+)$/, 'trong tổ đội · $1'],
  [/^away \(covered\)$/, 'vắng mặt (có người thay)'],
  [
    /^(.+) had no spot in the party: back at the front of the line$/,
    '$1 không có vị trí trong tổ đội: quay lại đầu hàng',
  ],
  [
    /^(.+) is no longer a co-leader: back at the front of the line$/,
    '$1 không còn là phó đội trưởng: quay lại đầu hàng',
  ],
  [
    /^Everyone: the line, subscribers and the Discord channel \((\d+)\+\)$/,
    'Mọi người: hàng chờ, người theo dõi và kênh Discord ($1+)',
  ],
  [
    /^Subscribers and the Discord channel \((\d+)\+\)$/,
    'Người theo dõi và kênh Discord ($1+)',
  ],
  [/^(.+) is pinging you$/, '$1 đang gọi bạn'],
  [/^Pinged (.+)$/, 'Đã gọi $1'],
  [/^Whisper (.+)$/, 'Nhắn mật $1'],
  [/^You’re #(\d+) in line · Ch (\d+)$/, 'Bạn đứng #$1 trong hàng · Kênh $2'],
  [/^You’re called to (.+) · Ch (\d+)$/, 'Bạn được gọi vào $1 · Kênh $2'],
  [
    /^Ping (.+): an alert in their overlay, and a Discord DM if linked$/,
    'Gọi $1: thông báo trong overlay, và tin nhắn Discord nếu đã liên kết',
  ],
  [
    /^Ping (.+) again: an alert in their overlay, and a Discord DM if linked$/,
    'Gọi lại $1: thông báo trong overlay, và tin nhắn Discord nếu đã liên kết',
  ],
  [/^Ping (.+)$/, 'Gọi $1'],
  [/^training in (.+)$/, 'đang luyện ở $1'],
  [/^Ch (\d+)$/, 'Kênh $1'],
  [/^#(\d+) in line$/, '#$1 trong hàng'],
  [/^(\d+(?:h(?: \d+m)?|m)) left$/, 'còn $1'],
  [/^over (\d.*)$/, 'quá $1'],
  [/^back in (.+)$/, 'quay lại sau $1'],
  [/^(~?)in (\d.*)$/, '$1sau $2'],
  [/^up (~?)in (\d.*)$/, 'đến lượt $1sau $2'],
  [/^up next$/, 'kế tiếp'],
  [/^waiting (.+)$/, 'đã chờ $1'],
  [/^(\d+) min$/, '$1 phút'],
  [/^(\d+) h (\d+) min$/, '$1 giờ $2 phút'],
  [/^(\d+) h$/, '$1 giờ'],
  [/^ of (.+)$/, ' trên $1'],
  [/^of (.+)$/, 'trên $1'],
  [/^Called to (.+)$/, 'Được gọi đến $1'],
  [/^Called · (.+)$/, 'Đã gọi · $1'],
  [/^covering for $/, 'giữ chỗ cho '],
  [/^covering for (.+) \(away\)$/, 'giữ chỗ cho $1 (vắng)'],
  [/^Join · (.+)$/, 'Vào · $1'],
  [/^Swap (.+) for:$/, 'Đổi $1 với:'],
  [/^Swap (.+) out for…$/, 'Đổi $1 với…'],
  [/^Swap (.+) out$/, 'Đổi $1 ra'],
  [/^Cover for (.+)$/, 'Thay thế tạm cho $1'],
  [/^Someone covers for (.+)$/, 'Người giữ chỗ cho $1'],
  [/^More for (.+)$/, 'Thêm cho $1'],
  [/^Remove (.+) from party$/, 'Mời $1 ra khỏi tổ đội'],
  [/^Remove (.+)$/, 'Mời $1 ra'],
  [/^Add (.+) to line$/, 'Thêm $1 vào hàng'],
  [/^Add (.+) to party$/, 'Thêm $1 vào tổ đội'],
  [/^Add (.+) as co-leader$/, 'Thêm $1 làm phó đội trưởng'],
  [/^Swap (.+) in$/, 'Đổi $1 vào'],
  [/^Party · (.+) \(instead of (.+)\)$/, 'Tổ đội · $1 (thay cho $2)'],
  [
    /^Pick a registered player below, or add “(.+)” as a new player$/,
    'Chọn người chơi đã đăng ký bên dưới, hoặc thêm “$1” như người chơi mới',
  ],
  [
    /^Registered player: joins as themselves and gets alerts(.*)$/,
    'Người chơi đã đăng ký: vào hàng bằng tài khoản của họ và nhận thông báo$1',
  ],
  [
    /^(.+) steps out of (.+) for a while and keeps their place\. When the cover ends they get the spot back\.$/,
    '$1 rời $2 một lúc và vẫn giữ chỗ. Khi hết thời gian thay thế, họ được trả lại vị trí.',
  ],
  [/^#(\d+) in line · (.+)$/, '#$1 trong hàng · $2'],
  [/^(\d+) min$/, '$1 phút'],
  [
    /^Make (.+) the leader\? You lose the leader controls\.$/,
    'Chuyển $1 làm đội trưởng? Bạn sẽ mất quyền đội trưởng.',
  ],
  [/^Removed (.+), called (.+)$/, 'Đã mời $1 ra, đã gọi $2'],
  [/^Removed (.+)$/, 'Đã mời $1 ra'],
  [/^Swapped (.+) out for (.+)$/, 'Đã đổi $1 lấy $2'],
  [/^Swapped$/, 'Đã đổi'],
  [/^(.+) marked no-show$/, '$1 bị đánh dấu không đến'],
  [/^Copied “(.+)”: paste it in chat$/, 'Đã sao chép “$1”: dán vào khung chat'],
  [/^Copy “\/w (.+)” to whisper$/, 'Sao chép “/w $1” để nhắn mật'],
  [/^Couldn’t copy\. Type: (.+)$/, 'Không sao chép được. Hãy gõ: $1'],
  [/^Time’s up: (.+)$/, 'Hết giờ: $1'],
  [/^Late: (.+)$/, 'Trễ: $1'],
  [
    /^About (\d+) min left of your training time$/,
    'Còn khoảng $1 phút thời gian luyện của bạn',
  ],
  [/^(.+) added you to the line: (.+)$/, '$1 đã thêm bạn vào hàng: $2'],
  [/^(.+) made you a co-leader: (.+)$/, '$1 đã đặt bạn làm phó đội trưởng: $2'],
  [/^You’re up: (.+)$/, 'Đến lượt bạn: $1'],
  [/^Go to Ch (\d+) · (.+)$/, 'Đến Kênh $1 · $2'],
  [
    /^(.+) will invite you\. Arrive within the timer\.$/,
    '$1 sẽ mời bạn. Hãy đến trước khi hết giờ.',
  ],
  [/^You’re up (.+) · around (.+)$/, 'Đến lượt bạn $1 · khoảng $2'],
  [/^Back by (.+); you keep your place$/, 'Quay lại trước $1; bạn vẫn giữ chỗ'],
  [/^Until (.+)$/, 'Đến $1'],
  [
    /^Your queue moved to Ch (\d+) \((.+)\)$/,
    'Hàng chờ của bạn đã chuyển sang Kênh $1 ($2)',
  ],
  [/^(.+) was closed by the leader$/, '$1 đã bị đội trưởng đóng'],
  [
    /^You were removed from the room “(.+)”$/,
    'Bạn đã bị mời ra khỏi phòng “$1”',
  ],
  [/^You were removed from (.+)$/, 'Bạn đã bị mời ra khỏi $1'],
  [
    /^The room “(.+)” was closed by the host$/,
    'Phòng “$1” đã bị chủ phòng đóng',
  ],
  [/^You lead this queue$/, 'Bạn là đội trưởng hàng chờ này'],
  [/^You co-lead this queue$/, 'Bạn là phó đội trưởng hàng chờ này'],
  [/^Training time:$/, 'Thời gian luyện:'],
  // System notifications
  [/^You’re up in Ch (\d+), (.+)$/, 'Đến lượt bạn ở Kênh $1, $2'],
  [/^(\d+) min to arrive$/, '$1 phút để đến'],
  [/^Fill needed in Ch (\d+), (.+)$/, 'Cần người lấp chỗ ở Kênh $1, $2'],
  [/^Accept in the (overlay|app)$/, 'Nhận trong $1'],
  [/^Queue moved$/, 'Hàng chờ đã chuyển'],
  [/^Now on Ch (\d+), (.+)$/, 'Giờ ở Kênh $1, $2'],
  [/^Queue closed$/, 'Hàng chờ đã đóng'],
  [
    /^(.+) on Ch (\d+) was closed by the leader$/,
    '$1 ở Kênh $2 đã bị đội trưởng đóng',
  ],
  [/^(.+) made you a co-leader$/, '$1 đã đặt bạn làm phó đội trưởng'],
  [/^(.+) added you to a queue$/, '$1 đã thêm bạn vào hàng chờ'],
  [/^you can run the queue$/, 'bạn có thể điều hành hàng chờ'],
  [/^you'll be alerted when called$/, 'bạn sẽ được báo khi đến lượt'],
  [/^You’re up!$/, 'Đến lượt bạn!'],
  [/^Fill needed$/, 'Cần người lấp chỗ'],
  // Activity log
  [/^(.+) opened the queue on Ch (\d+)$/, '$1 đã mở hàng chờ ở Kênh $2'],
  [/^(.+) joined the line for (.+)$/, '$1 đã vào hàng chờ $2'],
  [/^(.+) joined the line$/, '$1 đã vào hàng'],
  [/^(.+) left the line$/, '$1 đã rời hàng'],
  [/^(.+) left the party$/, '$1 đã rời tổ đội'],
  [/^(.+) called (.+) to (.+)$/, '$1 đã gọi $2 vào $3'],
  [
    /^(.+) seated (.+) in (.+) straight from the line$/,
    '$1 đã xếp $2 vào $3 thẳng từ hàng chờ',
  ],
  [/^(.+) seated (.+) in (.+)$/, '$1 đã xếp $2 vào $3'],
  [/^(.+) is on the way$/, '$1 đang tới'],
  [/^(.+) added (.+) by hand$/, '$1 đã thêm $2 thủ công'],
  [/^(.+) added (.+) to the line$/, '$1 đã thêm $2 vào hàng'],
  [/^(.+) added (.+) to the party in (.+)$/, '$1 đã thêm $2 vào tổ đội ở $3'],
  [
    /^(.+) didn’t show \(skip (\d+)\), back of the line$/,
    '$1 không đến (lần $2), về cuối hàng',
  ],
  [/^(.+) finished in (.+)$/, '$1 đã luyện xong ở $2'],
  [/^(.+) swapped (.+) out for (.+) in (.+)$/, '$1 đã đổi $2 lấy $3 ở $4'],
  [/^(.+) removed (.+) from the party$/, '$1 đã mời $2 ra khỏi tổ đội'],
  [/^(.+) removed (.+)$/, '$1 đã mời $2 ra'],
  [/^(.+) made (.+) a co-leader.*$/, '$1 đã đặt $2 làm phó đội trưởng'],
  [
    /^(.+) set (.+)’s training time to (\d+) min$/,
    '$1 đã đặt thời gian luyện của $2 là $3 phút',
  ],
  [
    /^(.+) changed (.+)’s training time to (\d+) min$/,
    '$1 đã đổi thời gian luyện của $2 thành $3 phút',
  ],
  [/^(.+) handed leadership to (.+)$/, '$1 đã chuyển quyền đội trưởng cho $2'],
  [/^(.+) moved the queue to Ch (\d+)$/, '$1 đã chuyển hàng chờ sang Kênh $2'],
  [/^(.+) pinged (.+) to fill (.+)$/, '$1 đã gửi thông báo lấp chỗ $3'],
  [/^(.+) took the fill for (.+)$/, '$1 đã nhận lấp chỗ $2'],
];

function translateCore(s: string): string | null {
  const exact = VIETNAMESE[s];
  if (exact !== undefined) return exact;
  for (const [pattern, replacement] of VIETNAMESE_PATTERNS)
    if (pattern.test(s)) return s.replace(pattern, replacement);
  return null;
}

/** Translate one piece of text to the current language (English text is the key). */
export function t(text: string): string {
  if (lang.value === 'en' || !text) return text;
  const lead = text.match(/^\s*/)![0];
  const trail = text.match(/\s*$/)![0];
  const core = text.trim();
  if (!core) return text;
  const full = translateCore(text); // phrases that keep their own spaces, like " (you)"
  if (full !== null) return full;
  const whole = translateCore(core);
  if (whole !== null) return lead + whole + trail;
  if (core.includes(' · ')) {
    const parts = core.split(' · ');
    const translated = parts.map(p => translateCore(p) ?? p);
    if (translated.some((p, i) => p !== parts[i]))
      return lead + translated.join(' · ') + trail;
  }
  return text;
}

// ---------- applying it to the page ----------

const ORIG = new WeakMap<Node, string>(); // the English text a node had, so it can switch back
const ATTRS = ['title', 'aria-label', 'placeholder'] as const;
const ORIG_ATTR = new WeakMap<Element, Record<string, string>>();
let observer: MutationObserver | null = null;
let busy = false;

function skip(element: Element | null): boolean {
  return !!element?.closest(
    'script, style, textarea, input, [translate="no"], [data-notranslate], .key-box',
  );
}

const WROTE = new WeakMap<Text, string>(); // what we last wrote into a node

/** The English a text node stands for: what we saved, unless Preact has written new text since. */
function englishOf(n: Text): string {
  const w = WROTE.get(n);
  if (w !== undefined && n.data === w) return ORIG.get(n) ?? n.data;
  ORIG.set(n, n.data);
  return n.data;
}
function write(n: Text, v: string) {
  WROTE.set(n, v);
  if (n.data !== v) n.data = v;
}

/**
 * An element whose children are all text (e.g. `Ch {n} · {map}` makes four text nodes): translate
 * the joined text as one phrase; the first node gets the result and the rest are emptied.
 */
function doJoined(element: Element): boolean {
  const kids = element.childNodes;
  if (kids.length < 2) return false;
  for (const child of kids) if (child.nodeType !== Node.TEXT_NODE) return false;
  const texts = [...kids] as Text[];
  const englishTexts = texts.map(englishOf);
  const joined = englishTexts.join('');
  const out = t(joined);
  if (out === joined) {
    texts.forEach((n, i) => write(n, t(englishTexts[i])));
    return true;
  }
  write(texts[0], out);
  for (const n of texts.slice(1)) write(n, '');
  return true;
}

function doText(n: Text) {
  const p = n.parentElement;
  if (!p || skip(p)) return;
  if (doJoined(p)) return;
  write(n, t(englishOf(n)));
}

function translateElement(element: Element) {
  if (skip(element)) return;
  let orig = ORIG_ATTR.get(element);
  for (const attribute of ATTRS) {
    const v = element.getAttribute(attribute);
    if (v === null) continue;
    orig ??= {};
    const known = orig[attribute];
    const english = known !== undefined && v === t(known) ? known : v;
    orig[attribute] = english;
    const out = t(english);
    if (out !== v) element.setAttribute(attribute, out);
  }
  if (orig) ORIG_ATTR.set(element, orig);
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    doText(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  translateElement(root as Element);
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  );
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
    else translateElement(n as Element);
  }
}

function retranslateAll() {
  if (!document.body) return;
  busy = true;
  walk(document.body);
  if (document.title)
    document.title = t(
      ORIG.get(document) ??
        (ORIG.set(document, document.title), document.title),
    );
  busy = false;
}

/** Start translating the page; call once per page (web and overlay). */
export function startTranslator() {
  document.documentElement.lang = lang.value;
  if (observer) return;
  observer = new MutationObserver(muts => {
    if (busy) return;
    busy = true;
    for (const m of muts) {
      if (m.type === 'characterData') doText(m.target as Text);
      else if (m.type === 'attributes') translateElement(m.target as Element);
      else m.addedNodes.forEach(n => walk(n));
    }
    busy = false;
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });
  retranslateAll();
}

// Another tab or the overlay window changed the language: follow it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (
      e.key === KEY &&
      (e.newValue === 'en' || e.newValue === 'vi') &&
      e.newValue !== lang.value
    ) {
      lang.value = e.newValue;
      retranslateAll();
    }
  });
}
