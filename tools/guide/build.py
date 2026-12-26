import json

D = "/home/claude/guide2/shots"
B = json.load(open(f"{D}/boxes.json"))


def bot(bs, pad=10):
    return max(b["y"] + b["height"] for b in bs if b) + pad


def S(img, top, bottom, marks, w=380, nat=380, left=0, right=None):
    return dict(
        img=img,
        top=top,
        bottom=bottom,
        marks=[m for m in marks if m],
        w=w,
        nat=nat,
        left=left,
        right=right or nat,
    )


LEAD = {
    "en": dict(
        title="Training Queue · Leader guide",
        sub="Run your training party from the overlay: a small window that stays on top of the game.",
        tag="8 steps",
        foot="In Discord, a server manager types /setup once in the queue channel. Players can then join, get called and hand over without you clicking. Questions? Ask in the Discord.",
        steps=[
            (
                "Open the overlay",
                "On the site, click Open overlay.",
                [
                    (
                        "Open overlay",
                        "A small window pops out and stays on top of the game. Play in windowed or borderless mode.",
                    ),
                    (
                        "i",
                        "The Tiếng Việt button switches the app to Vietnamese.",
                    ),
                ],
            ),
            (
                "Start a queue",
                "In the overlay, tap New queue.",
                [
                    (
                        "Map",
                        "Party spots (Octo, Duskmander…) come from the map.",
                    ),
                    ("Channel", "The channel you train on."),
                    (
                        "Where you are",
                        "In a spot, in the party without a spot (e.g. buffing), or just running it.",
                    ),
                    (
                        "Call players automatically",
                        "On by default: when a spot opens, the next player is called without a click.",
                    ),
                    (
                        "Open queue",
                        "Players can now find it in the overlay and on Discord.",
                    ),
                ],
            ),
            (
                "Your party",
                "Everyone in a spot, with your most-used tools.",
                [
                    (
                        "Name and icons",
                        "The speech bubble copies “/w Name”; the person + copies “/invite Name”.",
                    ),
                    (
                        "Status",
                        "OVERLAY or APP: sees alerts. DISCORD: gets DMs. OFFLINE / NO APP: whisper them.",
                    ),
                    (
                        "Training time",
                        "Set or extend it. When it runs out, the player is asked to stay longer or hand over.",
                    ),
                    (
                        "Cover",
                        "Someone fills the spot while the player is away.",
                    ),
                    (
                        "Remove",
                        "Takes them out and calls the next player. Undo for 5 s.",
                    ),
                    ("⋯", "Swap with someone in line, co-leader, make leader."),
                ],
            ),
            (
                "Open spots",
                "Open spots are highlighted, with one button for what to do next.",
                [
                    ("OPEN", "The Party header counts open spots too."),
                    (
                        "Call Pengu",
                        "Calls the next player who wants this spot and copies “/w Name”.",
                    ),
                    (
                        "Ping for fill",
                        "Shown when nobody in line wants the spot: asks followers and Discord to fill it.",
                    ),
                    (
                        "⋯",
                        "Ping for fill anyway, or reserve the spot for a guild (its members are called first).",
                    ),
                ],
            ),
            (
                "The waiting line",
                "Who’s next and how long they’ve waited.",
                [
                    (
                        "Call next",
                        "Says who it calls and to which spot. Shortcut N.",
                    ),
                    (
                        "Drag",
                        "Reorder the line, or drop someone onto a spot to seat or swap them.",
                    ),
                    (
                        "Dot",
                        "Green: overlay. Blue: site. Purple: Discord. Grey: offline. Dashed: added by hand.",
                    ),
                    (
                        "⋯",
                        "Ping them (overlay alert and Discord DM), move to front, or remove.",
                    ),
                    (
                        "Add player · A",
                        "Add someone by IGN, to the line or straight into a spot.",
                    ),
                ],
            ),
            (
                "When someone is called",
                "They get an alert and about 3 minutes to arrive.",
                [
                    (
                        "/w  /invite",
                        "Copy the whisper or party-invite command for game chat.",
                    ),
                    ("Countdown", "Time left to show up. Turns red when late."),
                    (
                        "Seat · S",
                        "They’re in. Usually not needed: tapping “On my way” seats them.",
                    ),
                    (
                        "No-show · X",
                        "They didn’t come: they’re taken out of the line and the next player is called.",
                    ),
                ],
            ),
            (
                "Keep it small + settings",
                "Collapse to one line while you train.",
                [
                    (
                        "Collapse",
                        "One line with Call next. Click it to open back up.",
                    ),
                    ("Settings", "Language, sounds, pause or close the queue."),
                    ("Language", "English or Tiếng Việt."),
                    (
                        "Click a name to copy",
                        "What clicking a name copies: “/w Name” or “/invite Name”.",
                    ),
                    (
                        "Auto-seat",
                        "Seat players as soon as they tap “On my way” (on by default).",
                    ),
                ],
            ),
            (
                "Leaders and hand-over",
                "Leaders have their own section, apart from the party.",
                [
                    (
                        "Leaders",
                        "Everyone running the queue. A leader training in a spot is listed here and in their spot.",
                    ),
                    (
                        "Take a spot",
                        "Put a leader who has no spot into an open one.",
                    ),
                    (
                        "Out / Join party",
                        "Move a leader out of the party (they keep leading) or back in.",
                    ),
                    (
                        "⋯",
                        "On a player’s row: swap, co-leader (leader controls), or make leader (hand the queue over).",
                    ),
                ],
            ),
        ],
    ),
    "vi": dict(
        title="Hàng chờ luyện cấp · Hướng dẫn đội trưởng",
        sub="Điều hành tổ đội luyện cấp bằng overlay: một cửa sổ nhỏ luôn nằm trên game.",
        tag="8 bước",
        foot="Trên Discord, người quản lý server gõ /setup một lần trong kênh hàng chờ. Sau đó người chơi tự vào hàng, được gọi và nhường chỗ mà bạn không cần bấm. Có thắc mắc? Hỏi trong Discord.",
        steps=[
            (
                "Mở overlay",
                "Trên trang web, bấm Mở overlay.",
                [
                    (
                        "Mở overlay",
                        "Một cửa sổ nhỏ bật ra và luôn nằm trên game. Hãy chơi ở chế độ cửa sổ hoặc không viền.",
                    ),
                    ("i", "Nút English chuyển ứng dụng sang tiếng Anh."),
                ],
            ),
            (
                "Tạo hàng chờ",
                "Trong overlay, bấm Hàng chờ mới.",
                [
                    (
                        "Bản đồ",
                        "Các vị trí (Octo, Duskmander…) lấy theo bản đồ.",
                    ),
                    ("Kênh", "Kênh bạn đang luyện."),
                    (
                        "Bạn ở đâu",
                        "Trong một vị trí, trong tổ đội nhưng không chiếm vị trí (ví dụ: buff), hoặc chỉ điều hành.",
                    ),
                    (
                        "Tự động gọi người chơi",
                        "Bật sẵn: khi có vị trí trống, người tiếp theo được gọi mà không cần bấm.",
                    ),
                    (
                        "Mở hàng chờ",
                        "Người chơi giờ có thể tìm thấy trong overlay và trên Discord.",
                    ),
                ],
            ),
            (
                "Tổ đội của bạn",
                "Mọi người đang giữ vị trí, cùng các công cụ hay dùng nhất.",
                [
                    (
                        "Tên và biểu tượng",
                        "Bong bóng chat sao chép “/w Tên”; biểu tượng người + sao chép “/invite Tên”.",
                    ),
                    (
                        "Trạng thái",
                        "OVERLAY hoặc APP: nhận thông báo. DISCORD: nhận tin nhắn riêng. NGOẠI TUYẾN / KHÔNG APP: hãy nhắn mật.",
                    ),
                    (
                        "Thời gian luyện",
                        "Đặt hoặc gia hạn. Khi hết giờ, người chơi được hỏi luyện tiếp hay nhường chỗ.",
                    ),
                    (
                        "Người thay",
                        "Có người giữ chỗ tạm khi người chơi vắng mặt.",
                    ),
                    (
                        "Cho ra",
                        "Cho họ ra và gọi người kế. Có thể hoàn tác trong 5 giây.",
                    ),
                    (
                        "⋯",
                        "Đổi với người trong hàng, phó đội trưởng, chuyển đội trưởng.",
                    ),
                ],
            ),
            (
                "Vị trí trống",
                "Vị trí trống được làm nổi bật, với một nút cho việc cần làm tiếp.",
                [
                    ("TRỐNG", "Tiêu đề Tổ đội cũng đếm số vị trí trống."),
                    (
                        "Gọi Pengu",
                        "Gọi người tiếp theo muốn vị trí này và sao chép “/w Tên”.",
                    ),
                    (
                        "Gọi lấp chỗ",
                        "Hiện khi không ai trong hàng muốn vị trí: nhờ người theo dõi và Discord lấp chỗ.",
                    ),
                    (
                        "⋯",
                        "Vẫn gọi lấp chỗ, hoặc giữ vị trí cho một bang hội (thành viên được gọi trước).",
                    ),
                ],
            ),
            (
                "Hàng chờ",
                "Ai kế tiếp và đã chờ bao lâu.",
                [
                    (
                        "Gọi tiếp",
                        "Ghi rõ sẽ gọi ai và vào vị trí nào. Phím tắt N.",
                    ),
                    (
                        "Kéo",
                        "Sắp xếp lại hàng, hoặc kéo vào một vị trí để xếp chỗ hay đổi người.",
                    ),
                    (
                        "Chấm",
                        "Xanh lá: overlay. Xanh dương: web. Tím: Discord. Xám: ngoại tuyến. Viền đứt: thêm thủ công.",
                    ),
                    (
                        "⋯",
                        "Gọi họ (thông báo overlay và tin nhắn Discord), lên đầu hàng, hoặc xóa.",
                    ),
                    (
                        "Thêm người chơi · A",
                        "Thêm người theo IGN, vào hàng hoặc thẳng vào một vị trí.",
                    ),
                ],
            ),
            (
                "Khi có người được gọi",
                "Họ nhận thông báo và có khoảng 3 phút để tới.",
                [
                    (
                        "/w  /invite",
                        "Sao chép lệnh nhắn mật hoặc mời vào tổ đội để dán vào chat game.",
                    ),
                    ("Đồng hồ", "Thời gian còn lại để tới. Chuyển đỏ khi trễ."),
                    (
                        "Xếp chỗ · S",
                        "Họ đã vào. Thường không cần: bấm “Đang tới” là được xếp chỗ.",
                    ),
                    (
                        "Không đến · X",
                        "Họ không tới: bị đưa ra khỏi hàng và người tiếp theo được gọi.",
                    ),
                ],
            ),
            (
                "Thu nhỏ + cài đặt",
                "Thu overlay thành một dòng khi đang luyện.",
                [
                    ("Thu nhỏ", "Một dòng có nút Gọi tiếp. Bấm vào để mở lại."),
                    (
                        "Cài đặt",
                        "Ngôn ngữ, âm thanh, tạm dừng hoặc đóng hàng chờ.",
                    ),
                    ("Ngôn ngữ", "English hoặc Tiếng Việt."),
                    (
                        "Bấm tên để sao chép",
                        "Bấm vào tên sẽ sao chép gì: “/w Tên” hoặc “/invite Tên”.",
                    ),
                    (
                        "Tự động xếp chỗ",
                        "Xếp chỗ ngay khi người được gọi bấm “Đang tới” (bật sẵn).",
                    ),
                ],
            ),
            (
                "Đội trưởng và chuyển quyền",
                "Đội trưởng có mục riêng, tách khỏi tổ đội.",
                [
                    (
                        "Đội trưởng",
                        "Những người điều hành hàng chờ. Đội trưởng đang luyện ở một vị trí sẽ có tên ở đây và ở vị trí đó.",
                    ),
                    (
                        "Chiếm vị trí",
                        "Đưa một đội trưởng chưa có vị trí vào vị trí trống.",
                    ),
                    (
                        "Rời / Vào tổ đội",
                        "Đưa đội trưởng ra khỏi tổ đội (vẫn điều hành) hoặc vào lại.",
                    ),
                    (
                        "⋯",
                        "Trên dòng người chơi: đổi người, phó đội trưởng (quyền điều hành), hoặc chuyển đội trưởng.",
                    ),
                ],
            ),
        ],
    ),
}

PLAY = {
    "en": dict(
        title="Training Queue · Player guide",
        sub="Join training queues from the overlay: a small window that stays on top of the game. Or do it all in Discord.",
        tag="8 steps",
        foot="In Discord: tap Join on a queue’s board or use /join. The bot DMs you when you’re called: tap On my way, and I’m done when you finish. More than one character? /character add.",
        steps=[
            (
                "Start",
                "Just your IGN. Nothing to remember.",
                [
                    (
                        "IGN",
                        "Your in-game name (guild optional). Used it before on another device? You’ll be asked “Is that you?”.",
                    ),
                    ("Start", "You’re in. This browser remembers you."),
                    (
                        "Sign in with Discord",
                        "Links your Discord, so the bot DMs you when you’re called.",
                    ),
                    (
                        "i",
                        "In Discord, the pinned Open the overlay button does this for you.",
                    ),
                ],
            ),
            (
                "Open the overlay",
                "On the site, click Open overlay.",
                [
                    (
                        "Open overlay",
                        "A small window pops out on top of the game. Play in windowed or borderless mode.",
                    ),
                    (
                        "i",
                        "The Tiếng Việt button switches the app to Vietnamese.",
                    ),
                ],
            ),
            (
                "Find a queue and join",
                "Search by map, channel or leader.",
                [
                    (
                        "Search",
                        "Type a map, a channel number or the leader’s name.",
                    ),
                    (
                        "Bell",
                        "Get a ping when this queue needs someone to fill a spot.",
                    ),
                    (
                        "Join",
                        "Join the line. If a spot is open, you’re called straight away.",
                    ),
                    (
                        "Spot type",
                        "Pick the spot you want, Any spot, or As leader (no spot).",
                    ),
                ],
            ),
            (
                "Waiting in line",
                "Your place updates live.",
                [
                    ("Your place", "Your position in line."),
                    ("Spot type", "Change the spot you’re waiting for."),
                    ("Leave", "Leave the line."),
                    ("The board", "See the whole party and the line."),
                ],
            ),
            (
                "Fill ping",
                "A spot needs someone right now.",
                [
                    ("Spot open", "The channel and spot that needs filling."),
                    ("Accept", "First to accept gets the spot."),
                ],
            ),
            (
                "When you’re called",
                "An alert that keeps ringing until you answer. Head over before the timer runs out.",
                [
                    ("Timer", "Time left to arrive (about 3 minutes)."),
                    ("On my way", "Usually seats you straight away."),
                    (
                        "Copy leader’s name",
                        "Copies “/w Leader” so you can whisper them in game.",
                    ),
                    (
                        "i",
                        "Miss it and you’re taken out of the line. Rejoin any time.",
                    ),
                ],
            ),
            (
                "In the party",
                "Train! Hand your spot on when you’re done.",
                [
                    ("I’m done", "Gives your spot to the next player."),
                    (
                        "Your row",
                        "Your spot, and your time left if a training time is set.",
                    ),
                    (
                        "i",
                        "When your planned time runs out you’re asked: +1h, or I’m done.",
                    ),
                ],
            ),
            (
                "Keep it small + settings",
                "Collapse to one line while you train.",
                [
                    (
                        "i",
                        "The arrow at the top folds the overlay into one line. Click it to open again.",
                    ),
                    ("Language", "English or Tiếng Việt."),
                    (
                        "i",
                        "More than one character? Use Switch character on the site.",
                    ),
                ],
            ),
        ],
    ),
    "vi": dict(
        title="Hàng chờ luyện cấp · Hướng dẫn người chơi",
        sub="Vào hàng chờ luyện cấp bằng overlay: một cửa sổ nhỏ luôn nằm trên game. Hoặc làm mọi thứ trên Discord.",
        tag="8 bước",
        foot="Trên Discord: bấm Join trên bảng hàng chờ hoặc dùng /join. Bot nhắn riêng khi bạn được gọi: bấm On my way, và I’m done khi luyện xong. Có nhiều nhân vật? /character add.",
        steps=[
            (
                "Bắt đầu",
                "Chỉ cần IGN. Không cần nhớ gì.",
                [
                    (
                        "IGN",
                        "Tên trong game (bang hội không bắt buộc). Đã dùng trên thiết bị khác? Bạn sẽ được hỏi “Có phải bạn?”.",
                    ),
                    ("Bắt đầu", "Xong. Trình duyệt sẽ nhớ bạn."),
                    (
                        "Đăng nhập bằng Discord",
                        "Liên kết Discord để bot nhắn riêng khi bạn được gọi.",
                    ),
                    (
                        "i",
                        "Trên Discord, nút Open the overlay được ghim sẽ làm việc này cho bạn.",
                    ),
                ],
            ),
            (
                "Mở overlay",
                "Trên trang web, bấm Mở overlay.",
                [
                    (
                        "Mở overlay",
                        "Một cửa sổ nhỏ bật ra nằm trên game. Hãy chơi ở chế độ cửa sổ hoặc không viền.",
                    ),
                    ("i", "Nút English chuyển ứng dụng sang tiếng Anh."),
                ],
            ),
            (
                "Tìm hàng chờ và vào",
                "Tìm theo bản đồ, kênh hoặc đội trưởng.",
                [
                    ("Tìm", "Gõ tên bản đồ, số kênh hoặc tên đội trưởng."),
                    (
                        "Chuông",
                        "Nhận thông báo khi hàng chờ này cần người lấp chỗ.",
                    ),
                    (
                        "Vào",
                        "Vào hàng chờ. Nếu có vị trí trống, bạn được gọi ngay.",
                    ),
                    (
                        "Loại vị trí",
                        "Chọn vị trí bạn muốn, Vị trí bất kỳ, hoặc Làm đội trưởng (không chiếm vị trí).",
                    ),
                ],
            ),
            (
                "Đang chờ trong hàng",
                "Thứ tự của bạn cập nhật trực tiếp.",
                [
                    ("Thứ tự", "Vị trí của bạn trong hàng."),
                    ("Loại vị trí", "Đổi loại vị trí bạn đang chờ."),
                    ("Rời đi", "Rời hàng chờ."),
                    ("Bảng", "Xem toàn bộ tổ đội và hàng chờ."),
                ],
            ),
            (
                "Gọi lấp chỗ",
                "Có vị trí cần người ngay bây giờ.",
                [
                    ("Chỗ trống", "Kênh và vị trí đang cần người."),
                    ("Nhận", "Ai nhận trước sẽ được vị trí."),
                ],
            ),
            (
                "Khi bạn được gọi",
                "Thông báo sẽ reo cho tới khi bạn trả lời. Hãy tới trước khi hết giờ.",
                [
                    ("Đồng hồ", "Thời gian còn lại để tới (khoảng 3 phút)."),
                    ("Đang tới", "Thường xếp chỗ cho bạn ngay."),
                    (
                        "Sao chép tên đội trưởng",
                        "Sao chép “/w Tên” để nhắn mật đội trưởng trong game.",
                    ),
                    (
                        "i",
                        "Lỡ lượt thì bạn bị đưa ra khỏi hàng. Có thể vào lại bất cứ lúc nào.",
                    ),
                ],
            ),
            (
                "Trong tổ đội",
                "Luyện thôi! Nhường chỗ khi xong.",
                [
                    ("Tôi xong", "Nhường vị trí cho người tiếp theo."),
                    (
                        "Dòng của bạn",
                        "Vị trí của bạn, và thời gian còn lại nếu có đặt thời gian luyện.",
                    ),
                    (
                        "i",
                        "Khi hết thời gian dự kiến, bạn được hỏi: +1 giờ, hoặc Tôi xong.",
                    ),
                ],
            ),
            (
                "Thu nhỏ + cài đặt",
                "Thu overlay thành một dòng khi đang luyện.",
                [
                    (
                        "i",
                        "Mũi tên ở trên cùng thu overlay thành một dòng. Bấm vào để mở lại.",
                    ),
                    ("Ngôn ngữ", "English hoặc Tiếng Việt."),
                    (
                        "i",
                        "Có nhiều nhân vật? Dùng Đổi nhân vật trên trang web.",
                    ),
                ],
            ),
        ],
    ),
}

for L in ["en", "vi"]:
    b = B[L]
    nq = b["newqueue"]
    a = b["add"]
    ld = b["leader"]
    if ld[0]:
        ld[0]["pos"] = "left"
    # Party rows only (down to the first open spot below Kitsuneko)
    party_bottom = bot([ld[1], ld[2]], 30)
    op = b["open"]
    line = b["line"]
    leader = [
        [S(f"home-{L}.png", 0, 64, b["home"], w=820, nat=900)],
        [
            S(
                f"newqueue-{L}.png",
                0,
                bot(nq, 12),
                [nq[0], nq[1], nq[2], nq[3], nq[4]],
            )
        ],
        [S(f"leader-{L}.png", int(ld[0]["y"]) - 30, party_bottom, ld)],
        [
            S(f"leader-{L}.png", int(op[0]["y"]) - 30, bot(op, 40), op),
            S(
                f"openmenu-{L}.png",
                int(b["openmenu"][0]["y"]) - 30,
                bot(b["openmenu"], 8),
                b["openmenu"][1:],
            ),
        ],
        [S(f"line-{L}.png", int(line[1]["y"]) - 40, bot(line, 8), line)],
        [
            S(
                f"called-{L}.png",
                int(b["called"][0]["y"]) - 40,
                bot(b["called"], 10),
                b["called"],
            )
        ],
        [
            S(f"bar-{L}.png", 0, 30, b["bar"]),
            S(f"mini-{L}.png", 0, 0, []),
            S(f"settings-{L}.png", 0, bot(b["settings"], 10), b["settings"]),
        ],
        [
            S(f"leaders-{L}.png", 0, bot(b["leaders"], 12), b["leaders"]),
            S(
                f"more-{L}.png",
                int(b["more"][0]["y"]) - 40,
                bot(b["more"], 10),
                b["more"][:1],
            ),
        ],
    ]
    # The open-spots step marks 4 things but its second shot only shows the menu: keep its marks unnumbered by passing none.
    leader[3][1]["marks"] = []
    t = dict(LEAD[L])
    t["shots"] = leader
    t["lang"] = L
    t["wide"] = [0, 7]
    json.dump(
        t, open(f"/home/claude/guide2/leader-{L}.json", "w"), ensure_ascii=False
    )
    ps = b["psignin"]
    player = [
        [
            S(
                f"psignin-{L}.png",
                int(ps[0]["y"]) - 90,
                bot(ps, 16),
                ps,
                w=380,
                nat=900,
                left=250,
                right=650,
            )
        ],
        [
            S(
                f"home-{L}.png",
                0,
                64,
                b["home"],
                w=380,
                nat=900,
                left=420,
                right=900,
            )
        ],
        [S(f"pjoin-{L}.png", 0, bot(b["pjoin"], 10), b["pjoin"])],
        [S(f"pline-{L}.png", 0, bot(b["pline"], 6) + 150, b["pline"])],
        [S(f"pfill-{L}.png", 0, bot(b["pfill"], 8) + 60, b["pfill"])],
        [S(f"pcalled-{L}.png", 0, bot(b["pcalled"], 8), b["pcalled"])],
        [S(f"pparty-{L}.png", 0, bot(b["pparty"], 10), b["pparty"])],
        [
            S(f"pmini-{L}.png", 0, 0, []),
            S(f"psettings-{L}.png", 0, bot(b["psettings"], 14), b["psettings"]),
        ],
    ]
    t = dict(PLAY[L])
    t["shots"] = player
    t["lang"] = L
    t["wide"] = []
    json.dump(
        t, open(f"/home/claude/guide2/player-{L}.json", "w"), ensure_ascii=False
    )
print("ok")
