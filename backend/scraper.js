const axios = require('axios');
const cheerio = require('cheerio');

class AnimeScraper {
    constructor() {
        this.sources = {
            nyaa: {
                baseUrl: 'https://nyaa.si',
                search: '/?q=ANIME_QUERY&c=1_2&s=seeders&o=desc',
                enabled: true
            },
            anime_tosho: {
                baseUrl: 'https://animetosho.org',
                search: '/search?q=ANIME_QUERY',
                enabled: true
            }
        };
        
        this.userAgents = [
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/92.0.4515.107 Safari/537.36',
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        ];
    }

    async searchAllSites(query, page = 1) {
        const results = [];
        
        console.log(`Starting search for: "${query}"`);
        
        // Search Nyaa.si
        if (this.sources.nyaa.enabled) {
            try {
                console.log('Searching Nyaa.si...');
                const nyaaResults = await this.searchNyaa(query, page);
                console.log(`Found ${nyaaResults.length} results from Nyaa.si`);
                results.push(...nyaaResults);
            } catch (error) {
                console.error('Nyaa.si search failed:', error.message);
            }
        }

        // Search AnimeTosho as fallback
        if (this.sources.anime_tosho.enabled && results.length === 0) {
            try {
                console.log('Searching AnimeTosho...');
                const toshoResults = await this.searchAnimeTosho(query, page);
                console.log(`Found ${toshoResults.length} results from AnimeTosho`);
                results.push(...toshoResults);
            } catch (error) {
                console.error('AnimeTosho search failed:', error.message);
            }
        }

        console.log(`Total results found: ${results.length}`);
        return this.sortBySeeders(results);
    }

    async searchNyaa(query, page = 1) {
    const searchUrl = `${this.sources.nyaa.baseUrl}${this.sources.nyaa.search.replace('ANIME_QUERY', encodeURIComponent(query))}&p=${page}`;
    
    console.log('Nyaa URL:', searchUrl);
    
    try {
        const response = await this.makeRequest(searchUrl);
        const $ = cheerio.load(response);
        const torrents = [];

        // Check if we got a blocked page
        if (response.includes('Cloudflare') || response.includes('cf-browser-verification')) {
            console.log('Cloudflare protection detected on Nyaa.si');
            return [];
        }

        const rows = $('table.torrent-list tbody tr');
        console.log(`Found ${rows.length} rows on Nyaa.si`);

        rows.each((index, row) => {
            try {
                const $row = $(row);
                const $cells = $row.find('td');
                
                if ($cells.length < 8) {
                    console.log(`Row ${index} has only ${$cells.length} cells, skipping`);
                    return;
                }

                // Nyaa.si structure based on the HTML you provided:
                // td[0]: Category icon
                // td[1]: colspan="2" - Contains title link and comments
                // td[2]: Download and magnet links
                // td[3]: Size (1.3 GiB)
                // td[4]: Date (2025-09-28 16:07)
                // td[5]: Seeders (1132)
                // td[6]: Leechers (18)
                // td[7]: Downloads (13200)

                // Extract title from the second cell (which has colspan="2")
                const titleCell = $cells.eq(1);
                const titleLink = titleCell.find('a[href^="/view/"]');
                let title = titleLink.text().trim();

// Clean up the title - remove comment numbers and extra whitespace
                title = title
                    .replace(/^\d+\s*/, '') // Remove leading numbers (comment counts)
                    .replace(/\s+/g, ' ')   // Normalize whitespace
                    .trim();
                
                if (!title) {
                    console.log(`No title found in row ${index}`);
                    return;
                }

                // Extract magnet link from the third cell
                const downloadCell = $cells.eq(2);
                const magnetLink = downloadCell.find('a[href^="magnet:"]').attr('href');
                
                if (!magnetLink) {
                    console.log(`No magnet link found in row ${index}`);
                    return;
                }

                // Extract other metadata
                const size = $cells.eq(3).text().trim();
                const date = $cells.eq(4).text().trim();
                const seeders = parseInt($cells.eq(5).text().trim()) || 0;
                const leechers = parseInt($cells.eq(6).text().trim()) || 0;
                const downloads = parseInt($cells.eq(7).text().trim()) || 0;

                torrents.push({
                    title: title,
                    magnet: magnetLink,
                    size: size,
                    date: date,
                    seeders: seeders,
                    leechers: leechers,
                    downloads: downloads,
                    source: 'nyaa.si',
                    quality: this.detectQuality(title),
                    episode: this.extractEpisode(title)
                });

                console.log(`Parsed Nyaa torrent: "${title.substring(0, 50)}..." - ${seeders} seeders`);

            } catch (error) {
                console.error(`Error parsing Nyaa row ${index}:`, error.message);
            }
        });

        console.log(`Successfully parsed ${torrents.length} torrents from Nyaa.si`);
        return torrents;
    } catch (error) {
        console.error('Nyaa search error:', error.message);
        return [];
    }
}

    async searchAnimeTosho(query, page = 1) {
        const searchUrl = `${this.sources.anime_tosho.baseUrl}${this.sources.anime_tosho.search.replace('ANIME_QUERY', encodeURIComponent(query))}&page=${page}`;
        
        console.log('AnimeTosho URL:', searchUrl);
        
        try {
            const response = await this.makeRequest(searchUrl);
            const $ = cheerio.load(response);
            const torrents = [];

            // Look for torrent links
            $('.home_list_entry').each((index, element) => {
                try {
                    const $element = $(element);
                    const titleLink = $element.find('.link a');
                    const title = titleLink.text().trim();
                    
                    if (!title) return;

                    // Find magnet link
                    const magnetLink = $element.find('a[href^="magnet:"]').attr('href');
                    if (!magnetLink) return;

                    const sizeElement = $element.find('.size');
                    const size = sizeElement.text().trim() || 'Unknown';

                    const seeders = 0; // AnimeTosho doesn't show seeders easily
                    const leechers = 0;

                    torrents.push({
                        title,
                        magnet: magnetLink,
                        size,
                        date: new Date().toISOString().split('T')[0],
                        seeders,
                        leechers,
                        source: 'animetosho.org',
                        quality: this.detectQuality(title),
                        episode: this.extractEpisode(title)
                    });
                } catch (error) {
                    console.error('Error parsing AnimeTosho entry:', error);
                }
            });

            return torrents;
        } catch (error) {
            console.error('AnimeTosho search error:', error.message);
            return [];
        }
    }

    async makeRequest(url, retries = 3) {
        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                const userAgent = this.userAgents[Math.floor(Math.random() * this.userAgents.length)];
                
                console.log(`Request attempt ${attempt} to: ${url}`);
                
                const response = await axios.get(url, {
                    headers: {
                        'User-Agent': userAgent,
                        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.5',
                        'Accept-Encoding': 'gzip, deflate, br',
                        'Connection': 'keep-alive',
                        'Upgrade-Insecure-Requests': '1',
                        'Sec-Fetch-Dest': 'document',
                        'Sec-Fetch-Mode': 'navigate',
                        'Sec-Fetch-Site': 'none',
                        'Cache-Control': 'max-age=0'
                    },
                    timeout: 15000,
                    validateStatus: function (status) {
                        return status >= 200 && status < 400; // Accept 3xx redirects
                    }
                });

                console.log(`Request successful, status: ${response.status}`);
                return response.data;

            } catch (error) {
                console.error(`Attempt ${attempt} failed:`, error.message);
                
                if (attempt === retries) {
                    throw error;
                }
                
                // Wait before retry
                await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
            }
        }
    }

    detectQuality(title) {
        const qualityPatterns = [
            { pattern: /4k|2160p|uhd/i, quality: '4K' },
            { pattern: /1080p|fhd/i, quality: '1080p' },
            { pattern: /720p|hd/i, quality: '720p' },
            { pattern: /480p|sd/i, quality: '480p' },
            { pattern: /360p/i, quality: '360p' }
        ];

        for (const { pattern, quality } of qualityPatterns) {
            if (pattern.test(title)) return quality;
        }
        return 'unknown';
    }

    extractEpisode(title) {
        const episodePatterns = [
            /Episode\s*(\d+)/i,
            /Ep\s*(\d+)/i,
            /\[(\d+)\]/,
            /E(\d+)/i,
            /\b(\d{2,3})\b/,
            / - (\d+) /,
            /\((\d+)\)/
        ];

        for (const pattern of episodePatterns) {
            const match = title.match(pattern);
            if (match && match[1]) {
                const ep = parseInt(match[1]);
                if (ep > 0 && ep < 2000) return ep;
            }
        }
        return null;
    }

    sortBySeeders(torrents) {
        return torrents.sort((a, b) => b.seeders - a.seeders);
    }

    // Test method to verify scraping works
    async testScraping() {
        const testQueries = ['one piece', 'attack on titan', 'demon slayer'];
        
        for (const query of testQueries) {
            console.log(`\n=== Testing search for: ${query} ===`);
            const results = await this.searchAllSites(query);
            console.log(`Results for "${query}": ${results.length}`);
            
            if (results.length > 0) {
                console.log('Sample result:', {
                    title: results[0].title,
                    source: results[0].source,
                    seeders: results[0].seeders
                });
            }
            
            await new Promise(resolve => setTimeout(resolve, 2000)); // Be nice to servers
        }
    }
}

module.exports = AnimeScraper;