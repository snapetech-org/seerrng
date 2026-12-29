# Localization fix list

Audit of 2026-12-28. This was the list of what to fix.

## Status, 2026-12-29

Machine fixes by `gpt-6-luna` were applied: 221 translations changed. 7 listed items were judged correct as they stand (mostly names and loanwords) and left alone. Variables and alphabets were checked by script; no native speaker has reviewed the wording. The findings below are the original audit.

## How this was checked

- **Scripted checks, every string:** 444,720 translations across 46 locales.
- **Model review, sample only:** `gpt-6-luna` read 1,840 translations (0.4% of the total). Strings outside the sample have not been reviewed for meaning.
- Findings are machine judgements. Confirm each before changing it.
- `fix-list.json` beside this file lists every item.

## Summary

| Check | Translations | Distinct strings |
| --- | ---: | ---: |
| Text in another alphabet | 1 | 1 |
| Left in English or wrong script | 109 | 107 |
| Suspiciously long | 2 | 2 |
| Model review: high | 65 | |
| Model review: medium | 49 | |
| Model review: low | 3 | |

## Model review findings

| Severity | Locale | Key | English | Now | Problem | Suggested |
| --- | --- | --- | --- | --- | --- | --- |
| high | ar | `components.BookDetails.viewRequestFormat` | `View {format} request` | `View {format} الطلب` | “View” remains in English, and the mixed word order is broken. | `عرض طلب {format}` |
| high | ar | `components.Settings.SettingsJobsCache.jobdisabled` | `{jobname} disabled.` | `{jobname} معاق` | معاق means disabled as a person; it is not the correct system status term here. | `تم تعطيل {jobname}.` |
| high | bg | `components.Layout.SearchInput.searchPlaceholder` | `Search movies, series, music, books, and people` | `Търсене на филми и сериали` | The translation omits music, books, and people from the search scope. | `Търсене на филми, сериали, музика, книги и хора` |
| high | ca | `components.Layout.SearchInput.searchPlaceholder` | `Search movies, series, music, books, and people` | `Cerqueu Pel·lícules i Sèries` | The translation omits music, books, and people from the search scope. | `Cerca pel·lícules, sèries, música, llibres i persones` |
| high | cs | `components.Layout.SearchInput.searchPlaceholder` | `Search movies, series, music, books, and people` | `Hledat filmy a seriály` | The translation omits music, books, and people from the search scope. | `Hledat filmy, seriály, hudbu, knihy a osoby` |
| high | es | `components.Settings.SettingsNetwork.apiRequestTimeoutTip` | `Maximum time (in seconds) to wait for responses from external services like Radarr, Sonarr…` | `Tiempo máximo (en segundos) para esperar respuestas de servicios externos como Radarr, Son…` | “Listo para 0” means “ready for 0,” losing the no-timeout instruction. | `Tiempo máximo (en segundos) de espera para respuestas de servicios externos como Radarr, S…` |
| high | es | `components.Settings.SettingsSwipe.aiNote` | `Optional: connect an AI provider to order each deck and explain why a title was picked. De…` | `Opcional: conectar un proveedor de inteligencia artificial para ordenar cada cubierta y ex…` | “Cubierta” and “girar” misrender card decks and swiping; “historia de los golpes” is also incorrect. | `Opcional: conecta un proveedor de IA para ordenar cada mazo y explicar por qué se eligió u…` |
| high | es | `utils.ApiMessage.me906cacd0c313217dab2` | `Discogs master identity mismatch` | `Descubre la identidad maestra` | This says “Discover the master identity,” omitting the mismatch meaning. | `Discordancia en la identidad maestra de Discogs.` |
| high | et | `components.Settings.AudiobookshelfModal.tokenRequired` | `Enter an Audiobookshelf user token.` | `Sisesta Audiobookshelfi kasutajatunnus.` | “kasutajatunnus” means user ID or credentials, not an authentication token. | `Sisesta Audiobookshelfi kasutaja tunnus.` |
| high | fr | `utils.ApiMessage.md7474ee27cb4ee329313` | `Unable to retrieve tv watch providers.` | `Impossible de récupérer les fournisseurs de suivi tv.` | “Fournisseurs de suivi” means tracking providers, not services where TV can be watched. | `Impossible de récupérer les fournisseurs de visionnage TV.` |
| high | id | `utils.ApiMessage.m77dbb592bfc8e274c449` | `Library availability changed or could not be verified. Refresh and review the current stat…` | `Ketersediaan perpustakaan berubah atau tidak dapat disahkan. memperbarui dan meninjau stat…` | The second sentence is an ungrammatical fragment and lacks an imperative subject. | `Ketersediaan perpustakaan berubah atau tidak dapat diverifikasi. Muat ulang dan periksa st…` |
| high | id | `utils.ApiMessage.mb250c449841ec6028d47` | `Steam returned an incomplete or unusually large game library. No library changes were save…` | `Steam mengembalikan perpustakaan permainan yang tidak lengkap atau tidak biasa besar.` | The translation omits the warning that no library changes were saved. | `Steam mengembalikan pustaka game yang tidak lengkap atau berukuran tidak biasa besar. Tida…` |
| high | id | `utils.ApiMessage.mec62dc1569c398edae24` | `enabledMediaCategories.{value0} must be a boolean.` | `{value0} harus menjadi boolean.` | The required enabledMediaCategories. field name is missing. | `enabledMediaCategories.{value0} harus berupa boolean.` |
| high | ja | `components.CollectionDetails.ServerActions.removed` | `Collection removed from {server}. Media files were not deleted.` | `削除されたコレクション {server}. メディアファイルが削除されていない` | The server placeholder is detached from the removal statement, and the result is ungrammatical. | `コレクションを{server}から削除しました。メディアファイルは削除されていません。` |
| high | ja | `components.Settings.readarrsettings` | `Book Acquisition Services` | `Bookshelf の設定` | The translation means “Bookshelf settings,” not book acquisition services. | `書籍の取得サービス` |
| high | ja | `components.TrackingControls.markEpisodeWatched` | `Mark episode watched` | `マーク・エピソード 見ました` | The wording is broken and does not form a grammatical instruction. | `エピソードを視聴済みとしてマーク` |
| high | ja | `utils.ApiMessage.m20028a45a430b34dcd1b` | `Bulk requests only support music and books.` | `マルクは音楽や本だけをサポートするよう求めています。` | The translation says “Mark requests,” changing bulk requests into a person named Mark. | `一括リクエストは音楽と書籍のみ対応しています。` |
| high | ja | `utils.ApiMessage.m6cf11e8eff157cbf1b4b` | `Sportarr returned an invalid profile list` | `Sportarrが不適切なプロフィールリストを返す` | The translation is incomplete and says the service returns a list, not that it returned one. | `Sportarrが無効なプロフィールリストを返しました` |
| high | ja | `utils.ApiMessage.mf80eae69b0a1785de2f9` | `Invalid collection ID` | `Invalid コレクション ID` | “Invalid” remains in English in an otherwise Japanese translation. | `無効なコレクションID` |
| high | ko | `components.Settings.readarrsettings` | `Book Acquisition Services` | `Bookshelf 설정` | The translation means “Bookshelf settings,” not book acquisition services. | `도서 획득 서비스` |
| high | ko | `components.TrackingControls.markEpisodeWatched` | `Mark episode watched` | `Mark 에피소드` | “Mark” is left in English, and the translation omits “watched.” | `에피소드를 시청 완료로 표시` |
| high | ko | `components.UserList.importedfromplex` | `<strong>{userCount}</strong> Plex {userCount, plural, one {user} other {users}} imported s…` | `<strong>{userCount}</strong>{userCount, plural, other {명의 Plex 사용자를}} 성공적으로 가져왔습니다!` | The plural expression omits the count and breaks the Plex user phrase. | `<strong>{userCount}</strong>명의 Plex 사용자를 성공적으로 가져왔습니다!` |
| high | ko | `utils.ApiMessage.m6fe1973f858b4dc3bc93` | `Password sign-in is disabled.` | `Password sign-in 는 꺼져 있습니다.` | The translation is mostly English and uses an ungrammatical Korean particle. | `비밀번호 로그인 기능이 비활성화되어 있습니다.` |
| high | sk | `components.Requests.viewAllHistoryTooltip` | `Remove the time-period filter to include older requests. Other filters remain unchanged.` | `Zruší filter obdobia a zobrazí aj staršie žiadosti. Ostatné filtre zostanú nezmenené.` | The Slovak imperative says to cancel the filter and display older requests, changing the instruction into a statement. | `Odstráňte filter obdobia, aby sa zobrazili aj staršie žiadosti. Ostatné filtre zostanú nez…` |
| high | sq | `components.Settings.plexlibrariesDescription` | `The libraries Seerr scans for titles. Set up and save your Plex connection settings, then …` | `Libraritë e Seerr skanojnë për tituj. Vendos dhe ruaj cilësimet e lidhjes Plex, pastaj kli…` | Says the libraries scan for titles, rather than Seerr scanning the libraries. | `Libraritë që Seerr skanon për tituj. Vendos dhe ruaj cilësimet e lidhjes me Plex, pastaj k…` |
| high | sr | `components.Settings.plexlibrariesDescription` | `The libraries Seerr scans for titles. Set up and save your Plex connection settings, then …` | `Seerr skenira sadržaj za imena. Podesite informacije o Plex konekciji, a zatim kliknite du…` | Says Seerr scans content for names, and changes “save” to “set up information.” | `Biblioteke koje Seerr skenira u potrazi za naslovima. Podesite i sačuvajte podešavanja Ple…` |
| high | vi | `notifications.agents.email.availableRequest4k` | `Your request for the following {mediaType} in 4K is now available:` | `Yêu cầu của bạn cho những điều sau {mediaType} hiện có 4K:` | Says the request is currently available in 4K; it omits the requested title meaning. | `Yêu cầu của bạn cho {mediaType} sau đây hiện đã có ở chất lượng 4K:` |
| high | vi | `notifications.agents.email.issueReopened` | `The {issueType} for the {mediaType} {subject} was reopened by {userName}.` | `Hạt {issueType} cho {mediaType} {subject} được mở lại bởi {userName}.` | “Hạt” means seed or district here, and the sentence is ungrammatical. | `{userName} đã mở lại {issueType} cho {mediaType} {subject}.` |
| high | vi | `notifications.agents.email.issueResolved` | `The {issueType} for the {mediaType} {subject} was marked as resolved by {userName}!` | `Hạt {issueType} cho {mediaType} {subject} được đánh dấu bởi {userName}!` | “Hạt” is incorrect here; the translation also omits “resolved.” | `{userName} đã đánh dấu {issueType} cho {mediaType} {subject} là đã giải quyết!` |
| high | vi | `notifications.agents.webpush.autoApproved` | `Automatically approved a new {quality}{mediaType} request from {userName}.` | `Tự động phê chuẩn một cái mới {quality}{mediaType} yêu cầu từ {userName}.` | The word order is broken. | `Đã tự động phê duyệt yêu cầu {mediaType} {quality} mới từ {userName}.` |
| high | vi | `notifications.agents.webpush.autoRequested` | `Automatically submitted a new {quality}{mediaType} request.` | `Tự động gửi một thư mới {quality}{mediaType} yêu cầu.` | The word order is broken, and “thư” means letter or mail. | `Tự động gửi yêu cầu {mediaType} {quality} mới.` |
| high | vi | `notifications.agents.webpush.issueReopened` | `The {issueType} was reopened by {userName}.` | `Hạt {issueType} được mở lại bởi {userName}.` | “Hạt” means seed or district here, and the sentence is ungrammatical. | `{userName} đã mở lại {issueType}.` |
| high | vi | `notifications.common.issueTypeNameMessage` | `{type, select, audio {Audio issue} video {Video issue} subtitles {Subtitle issue} other {I…` | `{type, select, audio {Audio vấn đề} video {Video vấn đề} subtitles {Chủ đề Subtitle} other…` | Video and audio are left in English; the subtitle branch is malformed. | `{type, select, audio {Vấn đề âm thanh} video {Vấn đề video} subtitles {Vấn đề phụ đề} othe…` |
| high | vi | `notifications.content.reopened` | `{issueType, select, video {Video Issue Reopened} audio {Audio Issue Reopened} subtitles {S…` | `{issueType, select, video {Video chủ đề mở lại} audio {Lời bài hát: Reopened} subtitles {S…` | The video and subtitle branches contain English terms and malformed phrasing. | `{issueType, select, video {Đã mở lại vấn đề video} audio {Đã mở lại vấn đề âm thanh} subti…` |
| high | vi | `notifications.content.resolved` | `{issueType, select, video {Video Issue Resolved} audio {Audio Issue Resolved} subtitles {S…` | `{issueType, select, video {Video vấn đề giải quyết} audio {Vấn đề âm thanh được giải quyết…` | “Video” and “Subtitle” are left in English; the video and subtitle phrases are malformed. | `{issueType, select, video {Đã giải quyết vấn đề video} audio {Đã giải quyết vấn đề âm than…` |
| high | vi | `notifications.event.pending` | `{mediaType, select, movie {New {quality}Movie Request} tv {New {quality}Series Request} mu…` | `{mediaType, select, movie {Mới {quality}Movie yêu cầu} tv {Mới {quality}Series yêu cầu} mu…` | Most branches retain English media terms and have malformed word order. | `{mediaType, select, movie {Yêu cầu phim {quality} mới} tv {Yêu cầu phim bộ {quality} mới} …` |
| high | zh-Hans | `notifications.agents.email.availableRequest4k` | `Your request for the following {mediaType} in 4K is now available:` | `你的请求如下: {mediaType} 在4K中,现在已有:` | Word order is broken and the availability meaning is unclear. | `您请求的以下 {mediaType} 现已提供 4K 版本：` |
| high | zh-Hans | `notifications.agents.email.issueReopened` | `The {issueType} for the {mediaType} {subject} was reopened by {userName}.` | `这个 {issueType} 联 合 国 {mediaType} {subject} 重新开放的 {userName}.` | The sentence is broken, and “联合国” is unrelated to the source. | `{userName} 重新开启了 {mediaType}《{subject}》的 {issueType}。` |
| high | zh-Hans | `notifications.agents.email.issueResolved` | `The {issueType} for the {mediaType} {subject} was marked as resolved by {userName}!` | `这个 {issueType} 联 合 国 {mediaType} {subject} 标为 {userName}!` | The sentence is broken, and “联合国” is unrelated to the source. | `{userName} 已将 {mediaType}《{subject}》的 {issueType} 标记为已解决！` |
| high | zh-Hans | `notifications.agents.webpush.autoApproved` | `Automatically approved a new {quality}{mediaType} request from {userName}.` | `自动核准新的 {quality}{mediaType} 来自 {userName}.` | The sentence omits “request” and is incomplete. | `已自动批准 {userName} 提交的新 {quality}{mediaType} 请求。` |
| high | zh-Hans | `notifications.agents.webpush.issueReopened` | `The {issueType} was reopened by {userName}.` | `这个 {issueType} 重新开放的 {userName}.` | The sentence is broken and does not clearly identify who reopened the issue. | `{userName} 重新开启了 {issueType}。` |
| high | zh-Hans | `notifications.common.issueTypeNameMessage` | `{type, select, audio {Audio issue} video {Video issue} subtitles {Subtitle issue} other {I…` | `{type, select, audio {音频问题} video {视频问题} subtitles {主题主题} other {问题}}` | The subtitle branch repeats “topic” and does not mean subtitle issue. | `{type, select, audio {音频问题} video {视频问题} subtitles {字幕问题} other {问题}}` |
| high | zh-Hans | `notifications.common.requestedBy` | `Requested By` | `请求日期` | Means “request date,” not the person who requested it. | `请求者` |
| high | zh-Hans | `notifications.common.softwareApprovedMessage` | `Your software request was approved and sent to its acquisition provider.` | `您的软件请求被批准 并发送给它的收购商。` | “收购商” means an acquirer; it is not an acquisition provider. | `您的软件请求已获批准，并已发送给其获取服务提供商。` |
| high | zh-Hans | `notifications.content.reopened` | `{issueType, select, video {Video Issue Reopened} audio {Audio Issue Reopened} subtitles {S…` | `{issueType, select, video {视频问题重新开放} audio {音频问题重新开放} subtitles {主条目 重新开放} other {问题重新开放}}` | The subtitle branch says “main entry” instead of “subtitle.” | `{issueType, select, video {视频问题已重新打开} audio {音频问题已重新打开} subtitles {字幕问题已重新打开} other {问题已重新…` |
| high | zh-Hans | `notifications.content.resolved` | `{issueType, select, video {Video Issue Resolved} audio {Audio Issue Resolved} subtitles {S…` | `{issueType, select, video {视频问题解决} audio {音频问题解决} subtitles {标题 解决问题} other {问题解决}}` | The subtitle branch says “title”; all branches omit the resolved status. | `{issueType, select, video {视频问题已解决} audio {音频问题已解决} subtitles {字幕问题已解决} other {问题已解决}}` |
| high | zh-Hans | `notifications.event.pending` | `{mediaType, select, movie {New {quality}Movie Request} tv {New {quality}Series Request} mu…` | `{mediaType, select, movie {新 {quality}Movie 请求} tv {新 {quality}S系列请求} music {新 {quality}音乐…` | Several branches retain English terms; the TV branch contains a malformed character. | `{mediaType, select, movie {新建 {quality}电影请求} tv {新建 {quality}剧集请求} music {新建 {quality}音乐请求…` |
| high | zh-Hant | `notifications.common.issueTypeNameMessage` | `{type, select, audio {Audio issue} video {Video issue} subtitles {Subtitle issue} other {I…` | `{type, select, audio {音頻問題} video {視頻問題} subtitles {主題主題} other {問題}}` | The subtitle branch repeats “topic” and does not mean subtitle issue. | `{type, select, audio {音訊問題} video {視頻問題} subtitles {字幕問題} other {問題}}` |
| high | zh-Hant | `notifications.content.reopened` | `{issueType, select, video {Video Issue Reopened} audio {Audio Issue Reopened} subtitles {S…` | `{issueType, select, video {視頻問題重新開放} audio {音頻問題重新開放} subtitles {主條目 重新開放} other {問題重新開放}}` | The subtitle branch says “main entry” instead of “subtitle.” | `{issueType, select, video {視頻問題已重新開啟} audio {音訊問題已重新開啟} subtitles {字幕問題已重新開啟} other {問題已重新…` |
| high | zh-Hant | `notifications.content.resolved` | `{issueType, select, video {Video Issue Resolved} audio {Audio Issue Resolved} subtitles {S…` | `{issueType, select, video {視頻問題解決} audio {音頻問題解決} subtitles {標題 解決問題} other {問題解決}}` | The subtitle branch says “title”; all branches omit the resolved status. | `{issueType, select, video {視頻問題已解決} audio {音訊問題已解決} subtitles {字幕問題已解決} other {問題已解決}}` |
| high | zh-Hant | `notifications.event.pending` | `{mediaType, select, movie {New {quality}Movie Request} tv {New {quality}Series Request} mu…` | `{mediaType, select, movie {新 {quality}Movie 請求} tv {新 {quality}S系列請求} music {新 {quality}音樂…` | Several branches retain English terms instead of translating the media types. | `{mediaType, select, movie {新建 {quality}電影請求} tv {新建 {quality}劇集請求} music {新建 {quality}音樂請求…` |
| high | zh_Hans | `components.Settings.SettingsDownloadClients.baseUrlTransmiss…` | `Leave empty to use /transmission. Set this only when Transmission is behind a different pa…` | `留空以使用/传送 。 仅在传输在不同的路径后面时设置 。` | The product name Transmission is mistranslated, and the path is malformed. | `留空以使用 /transmission。仅当 Transmission 位于不同路径下时才设置此项。` |
| high | zh_Hans | `library.mediaServerDisconnected` | `Link your {provider} account in Profile Settings to browse your personal media server libr…` | `链接 {provider} 账户在配置文件设置中浏览您的个人媒体服务器库。` | The phrase order is broken and does not clearly say where to link the account. | `在个人资料设置中关联您的 {provider} 账户，即可浏览您的个人媒体服务器媒体库。` |
| high | zh_Hans | `utils.ApiMessage.m3cfb52fa42ce79250a7f` | `Each platform mapping needs a valid system slug and IGDB platform ID.` | `每个平台地图都需要有效的系统插件和IGDB平台 ID。` | “地图” and “插件” mistranslate platform mapping and system slug. | `每个平台映射都需要有效的系统标识符和 IGDB 平台 ID。` |
| high | zh_Hans | `utils.ApiMessage.m9760cdc030df23b63561` | `Too many redirects resolving Cover Art Archive metadata` | `太多的重定向解决 Cover Art Archive 金属数据` | “金属数据” means metal data; metadata is mistranslated. | `解析 Cover Art Archive 中繼資料時發生過多重新導向` |
| high | zh_Hans | `utils.ApiMessage.m9992ab85d5d02d4d10fd` | `ROMarrNG request contract v{value0} is not supported` | `ROMarrNG 请求合同 v{value0} 未支持` | “合同” means a legal contract, not an API request contract. | `不支持 ROMarrNG 请求协议 v{value0}` |
| high | zh_Hans | `utils.ApiMessage.mc5087828b3deda3ed148` | `[Sportarr] Failed to retrieve cover for league {value0}: {value1}` | `[Sportarr] 未能获取联赛覆盖 {value0}: {value1}` | “覆盖” means coverage here, not cover artwork. | `[Sportarr] 未能获取联赛 {value0} 的封面：{value1}` |
| high | zh_Hans | `utils.ApiMessage.mdd8f130ac993a4bb99f3` | `The default Sportarr connection changed during setup. Refresh the page and retry.` | `默认的 Sportarr 连接在设置过程中发生了变化. 更新页面并退出。` | “退出” means exit, but the instruction asks the user to retry. | `默认的 Sportarr 连接在设置过程中发生了变化。请刷新页面后重试。` |
| high | zh_Hant | `components.Settings.SettingsDownloadClients.baseUrlTransmiss…` | `Leave empty to use /transmission. Set this only when Transmission is behind a different pa…` | `留空以使用/ 傳送 。 只在傳送位於不同路徑後才設定此項 。` | Transmission is mistranslated, and the instruction about its path is unclear. | `留空以使用 /transmission。僅當 Transmission 位於不同路徑下時才設定此項。` |
| high | zh_Hant | `library.mediaServerDisconnected` | `Link your {provider} account in Profile Settings to browse your personal media server libr…` | `連結您的 {provider} 在 Profile 設定中建立帳號來瀏覽您的個人媒體伺服器文庫。` | The provider, account, and settings are linked in an unintelligible phrase. | `在個人資料設定中連結您的 {provider} 帳號，即可瀏覽您的個人媒體伺服器媒體庫。` |
| high | zh_Hant | `utils.ApiMessage.m3cfb52fa42ce79250a7f` | `Each platform mapping needs a valid system slug and IGDB platform ID.` | `每個平台地圖都需要有效的系統插件和IGDB平台 ID。` | “地圖” and “插件” mistranslate platform mapping and system slug. | `每個平台對應都需要有效的系統代碼和 IGDB 平台 ID。` |
| high | zh_Hant | `utils.ApiMessage.m9760cdc030df23b63561` | `Too many redirects resolving Cover Art Archive metadata` | `太多的重定向解決 Cover Art Archive 金屬數據` | “金屬數據” means metal data; metadata is mistranslated. | `解析 Cover Art Archive 中繼資料時發生過多重新導向` |
| high | zh_Hant | `utils.ApiMessage.m9992ab85d5d02d4d10fd` | `ROMarrNG request contract v{value0} is not supported` | `ROMarrNG 請求合同 v{value0} 未支持` | “合同” means a legal contract, not an API request contract. | `不支援 ROMarrNG 請求協定 v{value0}` |
| high | zh_Hant | `utils.ApiMessage.mc5087828b3deda3ed148` | `[Sportarr] Failed to retrieve cover for league {value0}: {value1}` | `[Sportarr] 未能獲取聯賽覆蓋 {value0}: {value1}` | “覆蓋” means coverage here, not cover artwork. | `[Sportarr] 未能取得聯賽 {value0} 的封面：{value1}` |
| high | zh_Hant | `utils.ApiMessage.mdd8f130ac993a4bb99f3` | `The default Sportarr connection changed during setup. Refresh the page and retry.` | `默認的 Sportarr 連接在設置過程中發生了變化. 更新頁面並退出。` | “退出” means exit, but the instruction asks the user to retry. | `預設的 Sportarr 連線在設定過程中發生了變化。請重新整理頁面後重試。` |
| medium | ar | `components.Settings.SettingsJobsCache.runnow` | `Run Now` | `تنفيذ " الآن "` | The quotation marks split the phrase unnaturally and change the label's presentation. | `نفّذ الآن` |
| medium | de | `components.Settings.SettingsSwipe.aiNote` | `Optional: connect an AI provider to order each deck and explain why a title was picked. De…` | `Optional: Verbinden Sie einen KI-Anbieter, um jedes Deck zu bestellen und zu erklären, war…` | The complete description is left in English. | `Optional: Verbinden Sie einen KI-Anbieter, um jedes Deck zu sortieren und zu erklären, war…` |
| medium | de | `utils.ApiMessage.m15c172d0d568965539d0` | `A valid request ID is required for request admission.` | `Eine gültige Request-ID ist für die Request-Zulassung erforderlich.` | “Request-Zulassung” is an awkward literal rendering; the domain term is request submission. | `Für die Annahme der Anfrage ist eine gültige Anfrage-ID erforderlich.` |
| medium | es | `components.Settings.SettingsNetwork.proxyEnabledTip` | `Send ALL outgoing HTTP/HTTPS requests through a proxy server (host/port). Does NOT enable …` | `Enviar TODAS las solicitudes de HTTP/HTTPS salientes a través de un servidor proxy (host/p…` | This says the setting does not allow configuration, reversing the source meaning. | `Enviar TODAS las solicitudes HTTP/HTTPS salientes a través de un servidor proxy (host/puer…` |
| medium | es | `utils.ApiMessage.m2a38866203a5d661b795` | `Magazine search timed out.` | `La búsqueda de la revista terminó.` | It says the search ended, omitting that it timed out. | `Se agotó el tiempo de espera de la búsqueda de revistas.` |
| medium | es | `utils.ApiMessage.ma5155ff6ac3bb985f6e2` | `Collection identity changed.` | `Se ha cambiado la identidad colectiva.` | “Identidad colectiva” means collective identity, not the identity of a collection. | `La identidad de la colección ha cambiado.` |
| medium | et | `utils.ApiMessage.m4810730be56337be334c` | `Invalid advanced theme settings.` | `Vigased teema täpsemad seaded.` | “Vigased” means faulty; the source says the settings are invalid. | `Teema täpsemad seaded ei kehti.` |
| medium | et | `utils.ApiMessage.mfe57df7951ee7f5b4129` | `Prowlarr port must be between 1 and 65535.` | `Prowlarr port peab olema vahemikus 1 kuni 65535.` | “port” is left in English; Estonian uses “port”. | `Prowlarri port peab olema vahemikus 1 kuni 65535.` |
| medium | eu | `calendar.title` | `Release Calendar` | `Argitalpenen egutegia` | “Argitalpen” means publication; “Release Calendar” refers to media releases. | `Estreinaldien egutegia` |
| medium | eu | `pages.profile.advancedTheme.presetHelp` | `Applying a preset saves it to your account and keeps any supported token values already in…` | `Aurrezarpen bat aplikatzean, zure kontuan gordetzen da, eta editorean dauden tokenen balio…` | The final sentence says the values continue to be applied above the preset, which is unclear and reverses the override relation. | `Aurrezarpen bat aplikatzean, zure kontuan gordetzen da, eta editorean dauden token-balio b…` |
| medium | eu | `utils.ApiMessage.m0d7451a6f364ba6233f3` | `Slider provider id must be a positive decimal id.` | `Graduatzailearen hornitzailearen IDak ID hamartar positiboa izan behar du.` | The source requires a positive decimal ID; the translation says a positive decimal ID is required by the ID. | `Graduatzaile-hornitzailearen IDak zenbaki hamartar positiboa izan behar du.` |
| medium | fi | `components.PermissionEdit.autorequestMoviesDescription` | `Grant permission to automatically submit requests for non-4K movies via Plex Watchlist.` | `Anna oikeus automaattisille ei-4K elokuvapyynnöille Plex katsomislistan kautta.` | The translation omits the permission to submit requests automatically and misrenders the Plex Watchlist. | `Salli ei-4K-elokuvien pyyntöjen automaattinen lähettäminen Plexin katselulistan kautta.` |
| medium | fi | `components.RequestModal.watchAheadActiveForRequest` | `This request keeps {count} queued ahead.` | `Tämä pyyntö pitää {count} jonossa etukäteen.` | The translation says the request keeps items queued in advance, losing that they are ahead of it. | `Tämän pyynnön edellä jonossa on {count} pyyntöä.` |
| medium | fr | `utils.ApiMessage.m0602faccdad407e81382` | `Invalid book ID.` | `L’identité du livre invalide.` | The adjective is misplaced and the sentence is not grammatical French. | `Identifiant de livre invalide.` |
| medium | he | `components.RequestModal.watchAheadActiveForRequest` | `This request keeps {count} queued ahead.` | `הבקשה הזו משאירה {count} בתור מראש.` | The translation says the request leaves items queued in advance, obscuring that they are ahead of it. | `יש {count} בקשות בתור לפני הבקשה הזו.` |
| medium | hi | `components.SettingsProwlarr.keepApiKey` | `Keep saved API key` | `बचाना API कुंजी` | “बचाना” means save or rescue here, not keep or retain. | `सहेजी गई API कुंजी रखें` |
| medium | hi | `utils.ApiMessage.m5cf8074cff7d472f3935` | `Reader service did not return a grouping count.` | `रीडर सर्विस ने ग्रुपिंग काउंट लौटाया नहीं।` | The word order is unnatural and the technical phrase is unclear. | `रीडर सेवा ने ग्रुपिंग की संख्या नहीं लौटाई।` |
| medium | hu | `components.Settings.Notifications.NotificationsNtfy.validati…` | `You must provide a topic` | `Meg kell adnia egy topic-ot` | The English word “topic” is left untranslated. | `Meg kell adnia egy témát.` |
| medium | id | `components.Settings.SettingsMain.discoverRegionTip` | `Filter content by regional availability` | `Filter isi dengan ketersediaan regional` | The English verb “Filter” is left untranslated. | `Filterlah konten berdasarkan ketersediaan regional.` |
| medium | it | `components.UserProfile.UserSettings.UserNotificationSettings…` | `Your 30-character <UsersGroupsLink>user or group identifier</UsersGroupsLink>` | `La tua stringa di 30 caratteri <UsersGroupsLink>per identificare utente o un gruppo</Users…` | The phrase is ungrammatical and omits the article before “utente.” | `La tua stringa di 30 caratteri per identificare un utente o un gruppo: <UsersGroupsLink>ut…` |
| medium | ja | `i18n.manageUnavailable` | `This title must be added to a media service before it can be managed.` | `このタイトルは、管理できる前にメディアサービスに追加する必要があります。` | The Japanese says it must be added before it can be managed, reversing the source’s condition. | `このタイトルは、管理するにはメディアサービスに追加する必要があります。` |
| medium | ja | `utils.ApiMessage.m0d6eb603b4aea3f027a6` | `Bookshelf lookup returned no results.` | `Bookshelf lookup は結果が返ってこなかった。` | The Japanese is ungrammatical and leaves “Bookshelf lookup” untranslated. | `Bookshelfの検索で結果が見つかりませんでした。` |
| medium | ja | `utils.ApiMessage.m6fe1973f858b4dc3bc93` | `Password sign-in is disabled.` | `パスワード登録が無効です。` | 登録 means registration; the English says password sign-in is disabled. | `パスワードでのサインインは無効です。` |
| medium | ko | `utils.ApiMessage.m17c89749edbf455d5cee` | `Tunerr returned invalid recording rules.` | `Tunerr는 불법 기록 규칙을 반환했습니다.` | 불법 means illegal; the source says invalid recording rules. | `Tunerr가 유효하지 않은 녹음 규칙을 반환했습니다.` |
| medium | ko | `utils.ApiMessage.m6cf11e8eff157cbf1b4b` | `Sportarr returned an invalid profile list` | `Sportarr는 불법 프로필 목록을 반환했습니다.` | 불법 means illegal; the source says the profile list is invalid. | `Sportarr가 유효하지 않은 프로필 목록을 반환했습니다` |
| medium | lt | `components.NotificationTypeSelector.issuecommentDescription` | `Send notifications when issues receive new comments.` | `Siųsti pranešimus kai problema gauna nauja komentarą.` | The sentence has incorrect case and agreement, and is missing a comma. | `Siųsti pranešimus, kai prie problemos pridedama naujų komentarų.` |
| medium | lt | `components.RequestModal.Comic.defaultService` | `Default ({name})` | `Numatytoji paslauga ({name})` | The translation adds “service,” which is absent from the source. | `Numatytoji ({name})` |
| medium | nl | `components.Association.AssociationGraph.weakConnection` | `Weak connection` | `Zwak verband` | “Zwak verband” means a weak relationship or connection, not a weak network connection. | `Zwakke verbinding` |
| medium | ro | `components.ReaderGroupingAction.visibilityLocked` | `BookOrbit locks visibility when the scope is created. Change it in BookOrbit or remove and…` | `BookOrbit blochează setarea de vizibilitate la crearea domeniului de gestionare. Modifică …` | “Domeniu de gestionare” means management domain, not a managed scope. | `BookOrbit blochează vizibilitatea la crearea domeniului de aplicare. Schimbă setarea în Bo…` |
| medium | ro | `components.Settings.SettingsJobsCache.mylar-scan` | `Mylar Comics Scan` | `Scanare benzi desenate în Mylar` | “Scanare” means scanning, not the Mylar Comics Scan feature or task. | `Scanare de benzi desenate în Mylar` |
| medium | ro | `utils.ApiMessage.m32b0c4c001d5418a2b34` | `The selected download service is unavailable for cleanup.` | `Serviciul de descărcare selectat nu este disponibil pentru curățare.` | “Curățare” reads as cleaning and misses the technical cleanup operation. | `Serviciul de descărcare selectat nu este disponibil pentru eliminarea elementelor.` |
| medium | ru | `components.IdentityMappingPackControls.fileTooLarge` | `The title-match file must be 5 MiB or smaller.` | `Размер файла соответствий не должен превышать 5 МиБ.` | The translation omits that the file contains title matches. | `Размер файла с совпадениями названий не должен превышать 5 МиБ.` |
| medium | ru | `components.ReaderGroupingAction.visibilityLocked` | `BookOrbit locks visibility when the scope is created. Change it in BookOrbit or remove and…` | `BookOrbit фиксирует настройки видимости при создании области. Измените видимость в BookOrb…` | It omits that visibility is locked and instead says visibility settings are locked. | `BookOrbit фиксирует видимость при создании области. Измените её в BookOrbit или удалите уп…` |
| medium | ru | `notifications.agents.email.availableRequest4k` | `Your request for the following {mediaType} in 4K is now available:` | `Ваш запрос на {mediaType} в 4K стал доступен:` | It says the request became available, rather than the requested media being available. | `Запрошенный вами контент ({mediaType}) в 4K теперь доступен:` |
| medium | sk | `components.Settings.addrule` | `New Override Rule` | `Nové pravidlo prednosti` | “Prednosti” means priority or precedence, not an override rule. | `Nové pravidlo prepísania` |
| medium | sk | `utils.ApiMessage.m1ef85dd7fcecf9f6b2ef` | `[TMDB] Failed to fetch discover movies: {value0}` | `[TMDB] Nepodarilo sa načítať filmy na objavovanie: {value0}` | The wording describes “movies for discovery” rather than the Discover Movies category. | `Nepodarilo sa načítať filmy z kategórie Objavovanie: {value0}` |
| medium | vi | `notifications.agents.webpush.failed` | `Failed to process {quality}{mediaType} request.` | `Lỗi xử lý {quality}{mediaType} yêu cầu.` | The word order is incorrect. | `Không thể xử lý yêu cầu {mediaType} {quality}.` |
| medium | vi | `notifications.common.commentFrom` | `Comment from {userName}` | `Chú thích từ {userName}` | “Chú thích” means annotation or caption, not a comment. | `Bình luận từ {userName}` |
| medium | vi | `notifications.common.openIn` | `Open in {applicationTitle}` | `Mở {applicationTitle}` | The translation omits “in.” | `Mở trong {applicationTitle}` |
| medium | vi | `notifications.common.softwareApprovedMessage` | `Your software request was approved and sent to its acquisition provider.` | `Yêu cầu phần mềm của anh đã được chấp thuận và gửi đến nhà cung cấp nó.` | “Nó” ambiguously refers to the software request rather than its provider. | `Yêu cầu phần mềm của bạn đã được chấp thuận và gửi đến nhà cung cấp dịch vụ tải nội dung.` |
| medium | vi | `notifications.content.bookRequest` | `Book request` | `sách yêu cầu` | The words are in the wrong order. | `Yêu cầu sách` |
| medium | zh-Hans | `notifications.common.commentFrom` | `Comment from {userName}` | `注释来自 {userName}` | “注释” means annotation, not a user comment. | `来自 {userName} 的评论` |
| medium | zh-Hans | `notifications.common.viewMedia` | `View Media in {applicationTitle}` | `查看媒体 {applicationTitle}` | The translation omits the meaning of “in.” | `在 {applicationTitle} 中查看媒体` |
| medium | zh-Hans | `notifications.content.adultRequestDetails` | `Adult Scene request details are available in SeerrNG.` | `成人舞台请求详细信息可在 SeerrNG 中找到。` | “舞台” means a stage; this refers to an adult scene. | `成人场景请求详情可在 SeerrNG 中查看。` |
| medium | zh-Hant | `notifications.content.adultRequestDetails` | `Adult Scene request details are available in SeerrNG.` | `成人舞台請求詳細信息可在 SeerrNG 中找到。` | “舞台” means a stage; this refers to an adult scene. | `成人場景請求詳細資訊可在 SeerrNG 中查看。` |
| medium | zh_Hans | `components.TvDetails.TvCast.fullseriescast` | `Full Series Cast` | `演员阵容` | The translation omits “Full Series”; it only says cast. | `全剧演员阵容` |
| medium | zh_Hans | `utils.ApiMessage.m66023cbea356c5a0640f` | `endpoint must be a public HTTPS URL.` | `终点必须是公共 HTTPS URL。` | “终点” means endpoint in the sense of a destination, not a URL endpoint. | `endpoint 必须是公共 HTTPS URL。` |
| medium | zh_Hant | `components.TvDetails.TvCast.fullseriescast` | `Full Series Cast` | `演員陣容` | The translation omits “Full Series”; it only says cast. | `全劇演員陣容` |
| medium | zh_Hant | `utils.ApiMessage.m66023cbea356c5a0640f` | `endpoint must be a public HTTPS URL.` | `終點必須是公共 HTTPS URL。` | “終點” means endpoint in the sense of a destination, not a URL endpoint. | `endpoint 必須是公開的 HTTPS URL。` |
| low | fi | `components.Settings.LidarrModal.baseUrl` | `URL Base` | `URL-peruspolku` | “URL Base” means the base URL, not specifically a base path. | `URL-perusosoite` |
| low | lt | `utils.ApiMessage.m62c02b52018383634bc6` | `Audiobookshelf returned a user without an ID.` | `Audiobookshelf grąžino vartotoją be ID.` | Vartotojas means a consumer; naudotojas is the appropriate UI term for a user. | `Audiobookshelf grąžino naudotoją be ID.` |
| low | vi | `notifications.common.softwareDeclinedMessage` | `Your software request was declined.` | `Yêu cầu phần mềm của anh đã bị từ chối.` | Uses an overly familiar form of address absent from the source. | `Yêu cầu phần mềm của bạn đã bị từ chối.` |

## Text in another alphabet

Contains characters that do not belong to this language.

By locale: et 1

| Catalog | Key | English | Locales |
| --- | --- | --- | --- |
| `web` | `components.UserProfile.UserSettings.BookHomeSections.descrip…` | `Choose the book and audiobook rows on your Discover home, hide rows, and move them into yo…` | et |

## Left in English or wrong script

Identical to english, or no characters of the language's script; check, some are names.

By locale: sr 99, ar 4, hi 2, ko 1, ja 1, zh-Hant 1, zh-Hans 1

| Catalog | Key | English | Locales |
| --- | --- | --- | --- |
| `server` | `notifications.content.created` | `{issueType, select, video {New Video Issue Reported} audio {New Audio Issue Reported} subt…` | hi, zh-Hans, zh-Hant |
| `server` | `notifications.content.comment` | `{issueType, select, video {New Comment on Video Issue} audio {New Comment on Audio Issue} …` | hi |
| `web` | `components.CollectionRatings.loading` | `{source}: loading collection ratings.` | ar |
| `web` | `components.IssueDetails.IssueComment.areyousuredelete` | `Are you sure you want to delete this comment?` | sr |
| `web` | `components.IssueDetails.IssueComment.validationComment` | `You must enter a message` | sr |
| `web` | `components.Layout.SearchInput.searchPlaceholder` | `Search movies, series, music, books, and people` | sr |
| `web` | `components.Login.loginerror` | `Something went wrong while trying to sign in.` | sr |
| `web` | `components.Login.signinwithoverseerr` | `Use your {applicationTitle} account` | sr |
| `web` | `components.Login.signinwithplex` | `Use your Plex account` | sr |
| `web` | `components.Login.validationemailrequired` | `You must provide a valid email address` | sr |
| `web` | `components.Login.validationpasswordrequired` | `You must provide a password` | sr |
| `web` | `components.PermissionEdit.autoapprove4kMoviesDescription` | `Grant automatic approval for 4K movie requests.` | sr |
| `web` | `components.PermissionEdit.autoapprove4kSeriesDescription` | `Grant automatic approval for 4K series requests.` | sr |
| `web` | `components.RequestModal.requestCancel` | `Request for <strong>{title}</strong> canceled.` | sr |
| `web` | `components.RequestModal.requestSuccess` | `<strong>{title}</strong> requested successfully!` | sr |
| `web` | `components.RequestModal.requestfrom` | `{username}'s request is pending approval.` | sr |
| `web` | `components.ResetPassword.resetpassword` | `Reset your password` | sr |
| `web` | `components.ResetPassword.resetpasswordsuccessmessage` | `Password reset successfully!` | sr |
| `web` | `components.ResetPassword.validationemailrequired` | `You must provide a valid email address` | sr |
| `web` | `components.ResetPassword.validationpasswordminchars` | `Password is too short; should be a minimum of 8 characters` | sr |
| `web` | `components.ResetPassword.validationpasswordrequired` | `You must provide a password` | sr |
| `web` | `components.Settings.Notifications.NotificationsGotify.toastG…` | `Sending Gotify test notification…` | sr |
| `web` | `components.Settings.Notifications.NotificationsPushbullet.to…` | `Sending Pushbullet test notification…` | sr |
| `web` | `components.Settings.Notifications.NotificationsPushbullet.to…` | `Pushbullet test notification sent!` | sr |
| `web` | `components.Settings.Notifications.NotificationsPushbullet.va…` | `You must provide an access token` | sr |
| `web` | `components.Settings.Notifications.NotificationsPushover.toas…` | `Sending Pushover test notification…` | sr |
| `web` | `components.Settings.Notifications.NotificationsSlack.toastSl…` | `Sending Slack test notification…` | sr |
| `web` | `components.Settings.Notifications.NotificationsWebhook.valid…` | `You must provide a valid JSON payload` | sr |
| `web` | `components.Settings.Notifications.NotificationsWebhook.valid…` | `You must provide a valid URL` | sr |
| `web` | `components.Settings.Notifications.discordsettingsfailed` | `Discord notification settings failed to save.` | sr |
| `web` | `components.Settings.Notifications.discordsettingssaved` | `Discord notification settings saved successfully!` | sr |
| `web` | `components.Settings.Notifications.emailsettingsfailed` | `Email notification settings failed to save.` | sr |
| `web` | `components.Settings.Notifications.emailsettingssaved` | `Email notification settings saved successfully!` | sr |
| `web` | `components.Settings.Notifications.validationChatIdRequired` | `You must provide a valid chat ID` | sr |
| `web` | `components.Settings.Notifications.validationEmail` | `You must provide a valid email address` | sr |
| `web` | `components.Settings.Notifications.validationSmtpHostRequired` | `You must provide a valid hostname or IP address` | sr |
| `web` | `components.Settings.Notifications.validationSmtpPortRequired` | `You must provide a valid port number` | sr |
| `web` | `components.Settings.RadarrModal.loadingprofiles` | `Loading quality profiles…` | sr |
| `web` | `components.Settings.RadarrModal.loadingrootfolders` | `Loading root folders…` | sr |
| `web` | `components.Settings.RadarrModal.selectMinimumAvailability` | `Select minimum availability` | sr |
| `web` | `components.Settings.RadarrModal.selectQualityProfile` | `Select quality profile` | sr |
| `web` | `components.Settings.RadarrModal.selectRootFolder` | `Select root folder` | sr |
| `web` | `components.Settings.RadarrModal.testFirstQualityProfiles` | `Test connection to load quality profiles` | sr |
| `web` | `components.Settings.RadarrModal.testFirstRootFolders` | `Test connection to load root folders` | sr |
| `web` | `components.Settings.RadarrModal.toastRadarrTestSuccess` | `Radarr connection established successfully!` | sr |
| `web` | `components.Settings.RadarrModal.validationApiKeyRequired` | `You must provide an API key` | sr |
| `web` | `components.Settings.RadarrModal.validationApplicationUrl` | `You must provide a valid URL` | sr |
| `web` | `components.Settings.RadarrModal.validationHostnameRequired` | `You must provide a valid hostname or IP address` | sr |
| `web` | `components.Settings.RadarrModal.validationMinimumAvailabilit…` | `You must select a minimum availability` | sr |
| `web` | `components.Settings.RadarrModal.validationNameRequired` | `You must provide a server name` | sr |
| `web` | `components.Settings.RadarrModal.validationPortRequired` | `You must provide a valid port number` | sr |
| `web` | `components.Settings.RadarrModal.validationProfileRequired` | `You must select a quality profile` | sr |
| `web` | `components.Settings.RadarrModal.validationRootFolderRequired` | `You must select a root folder` | sr |
| `web` | `components.Settings.SettingsJobsCache.jobScheduleEditFailed` | `Something went wrong while saving the job.` | sr |
| `web` | `components.Settings.SettingsJobsCache.jobScheduleEditSaved` | `Job edited successfully!` | sr |
| `web` | `components.Settings.SettingsUsers.toastSettingsSuccess` | `User settings saved successfully!` | sr |
| `web` | `components.Settings.SonarrModal.loadinglanguageprofiles` | `Loading language profiles…` | sr |
| `web` | `components.Settings.SonarrModal.loadingprofiles` | `Loading quality profiles…` | sr |
| `web` | `components.Settings.SonarrModal.loadingrootfolders` | `Loading root folders…` | sr |
| `web` | `components.Settings.SonarrModal.selectLanguageProfile` | `Select language profile` | sr |
| `web` | `components.Settings.SonarrModal.selectQualityProfile` | `Select quality profile` | sr |
| `web` | `components.Settings.SonarrModal.selectRootFolder` | `Select root folder` | sr |
| `web` | `components.Settings.SonarrModal.testFirstQualityProfiles` | `Test connection to load quality profiles` | sr |
| `web` | `components.Settings.SonarrModal.testFirstRootFolders` | `Test connection to load root folders` | sr |
| `web` | `components.Settings.SonarrModal.toastSonarrTestSuccess` | `Sonarr connection established successfully!` | sr |
| `web` | `components.Settings.SonarrModal.validationApiKeyRequired` | `You must provide an API key` | sr |
| `web` | `components.Settings.SonarrModal.validationApplicationUrl` | `You must provide a valid URL` | sr |
| `web` | `components.Settings.SonarrModal.validationHostnameRequired` | `You must provide a valid hostname or IP address` | sr |
| `web` | `components.Settings.SonarrModal.validationLanguageProfileReq…` | `You must select a language profile` | sr |
| `web` | `components.Settings.SonarrModal.validationNameRequired` | `You must provide a server name` | sr |
| `web` | `components.Settings.SonarrModal.validationPortRequired` | `You must provide a valid port number` | sr |
| `web` | `components.Settings.SonarrModal.validationProfileRequired` | `You must select a quality profile` | sr |
| `web` | `components.Settings.SonarrModal.validationRootFolderRequired` | `You must select a root folder` | sr |
| `web` | `components.Settings.deleteserverconfirm` | `Are you sure you want to delete this server?` | sr |
| `web` | `components.Settings.manualscanDescription` | `Normally, this will only be run once every 24 hours. Seerr will check your Plex server's r…` | sr |
| `web` | `components.Settings.plexlibrariesDescription` | `The libraries Seerr scans for titles. Set up and save your Plex connection settings, then …` | sr |
| `web` | `components.Settings.plexsettingsDescription` | `Configure the settings for your Plex server. Seerr scans your Plex libraries to determine …` | sr |
| `web` | `components.Settings.tautulliSettingsDescription` | `Optionally configure the settings for your Tautulli server. Seerr fetches watch history da…` | sr |
| `web` | `components.Settings.toastPlexConnectingSuccess` | `Plex connection established successfully!` | sr |
| `web` | `components.Settings.toastPlexRefresh` | `Retrieving server list from Plex…` | sr |
| `web` | `components.Settings.toastPlexRefreshFailure` | `Failed to retrieve Plex server list.` | sr |
| `web` | `components.Settings.toastPlexRefreshSuccess` | `Plex server list retrieved successfully!` | sr |
| `web` | `components.Settings.toastTautulliSettingsFailure` | `Something went wrong while saving Tautulli settings.` | sr |
| `web` | `components.Settings.validationHostnameRequired` | `You must provide a valid hostname or IP address` | sr |
| `web` | `components.Settings.validationPortRequired` | `You must provide a valid port number` | sr |
| `web` | `components.Settings.validationUrl` | `You must provide a valid URL` | sr |
| `web` | `components.Setup.signinMessage` | `Get started by signing in` | sr |
| `web` | `components.TrackingControls.loadingWatchState` | `Loading provider episode status…` | ar |
| `web` | `components.UserList.deleteconfirm` | `Are you sure you want to delete this user? All of their request data will be permanently r…` | sr |
| `web` | `components.UserList.nouserstoimport` | `There are no Plex users to import.` | sr |
| `web` | `components.UserList.usercreatedfailedexisting` | `The provided email address is already in use by another user.` | sr |
| `web` | `components.UserList.userdeleted` | `User deleted successfully!` | sr |
| `web` | `components.UserList.userdeleteerror` | `Something went wrong while deleting the user.` | sr |
| `web` | `components.UserList.userssaved` | `User updates saved successfully!` | sr |
| `web` | `components.UserProfile.UserSettings.UserGeneralSettings.toas…` | `Settings saved successfully!` | sr |
| `web` | `components.UserProfile.UserSettings.UserNotificationSettings…` | `Encrypt email messages using <OpenPgpLink>OpenPGP</OpenPgpLink>` | sr |
| `web` | `components.UserProfile.UserSettings.UserNotificationSettings…` | `Send notifications with no sound` | sr |
| `web` | `components.UserProfile.UserSettings.UserPasswordChange.toast…` | `Password saved successfully!` | sr |
| `web` | `components.UserProfile.UserSettings.UserPasswordChange.valid…` | `You must confirm the new password` | sr |
| `web` | `components.UserProfile.UserSettings.UserPasswordChange.valid…` | `You must provide your current password` | sr |
| `web` | `components.UserProfile.UserSettings.UserPasswordChange.valid…` | `You must provide a new password` | sr |
| `web` | `components.UserProfile.UserSettings.UserPasswordChange.valid…` | `Password is too short; should be a minimum of 8 characters` | sr |
| `web` | `discovery.accounts.open` | `Open authorization page` | ar |
| `web` | `discovery.providers.loading` | `Loading discovery feed…` | ar |
| `web` | `i18n.resultsperpage` | `Display {pageSize} results per page` | sr |
| `web` | `utils.ApiMessage.m4a2d7df0ba891eeb21a5` | `[TMDB] Failed to fetch list {value0}: {value1}` | ko |
| `web` | `utils.ApiMessage.mdb963e50e8e9d7879dc1` | `declineOrphanedRequests called for media {value0} without the ''requests'' relation loaded` | ja |

## Suspiciously long

Far longer than the english.

By locale: vi 1, es 1

| Catalog | Key | English | Locales |
| --- | --- | --- | --- |
| `web` | `utils.ApiMessage.m19ebbec1ffed48d5cb5b` | `Invalid series catalog identity.` | vi |
| `web` | `utils.ApiMessage.me949c3f6816b8d193f97` | `Request dispatch outbox request id is invalid.` | es |
