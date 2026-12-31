# Changelog

## 0.2.0

- Finds more Hoopla matches for books with multiple authors, subtitles, or revised editions.
- Checks ebooks and audiobooks regardless of the format shown in Libby. When both are found, the link opens the ebook and the tooltip lists both formats.
- Handles multiple Hoopla editions and chooses a consistent link.
- Tries one additional search using the main title and primary author when an eligible search misses.
- Spaces requests across tabs and pauses searches when Hoopla rate limits requests. The error indicator explains when to try again.
