const express = require('express');
const cors = require('cors');
const http = require('http');
const socketIo = require('socket.io');
const AnimeScraper = require('./scraper');
const TorrentStreamer = require('./streamer');
const ResearchVLCStreamer = require('./research-vlc-streamer');
const EnhancedStreamer = require('./enhanced-streamer');

class ResearchServer {
    constructor() {
        this.app = express();
        this.server = http.createServer(this.app);
        this.io = socketIo(this.server, {
            cors: { origin: "*" }
        });
        
        this.scraper = new AnimeScraper();
        this.streamer = new TorrentStreamer();
        this.researchStreamer = new ResearchVLCStreamer();
        this.enhancedStreamer = new EnhancedStreamer();
        
        this.setupMiddleware();
        this.setupRoutes();
        this.setupSmartRoutes();
        this.setupSocket();
        
        this.streamer.setupStreamRoutes(this.app);
    }

    setupMiddleware() {
        this.app.use(cors());
        this.app.use(express.json());
        this.app.use(express.static('../frontend'));
    }

    setupRoutes() {
        // Existing routes
        this.app.get('/api/search', async (req, res) => {
            try {
                const { query, page = 1 } = req.query;
                console.log(`Searching for: ${query}`);
                
                const results = await this.scraper.searchAllSites(query, page);
                res.json({ success: true, data: results });
            } catch (error) {
                res.status(500).json({ success: false, error: error.message });
            }
        });

        this.app.get('/api/popular', async (req, res) => {
            try {
                const popularAnime = [
                    "One Piece", "Attack on Titan", "Demon Slayer",
                    "Jujutsu Kaisen", "My Hero Academia", "Naruto Shippuden"
                ];
                
                const results = [];
                for (const anime of popularAnime.slice(0, 3)) {
                    try {
                        const torrents = await this.scraper.searchAllSites(anime, 1);
                        if (torrents.length > 0) {
                            results.push({
                                title: anime,
                                torrents: torrents.slice(0, 5)
                            });
                        }
                        await new Promise(resolve => setTimeout(resolve, 2000));
                    } catch (error) {
                        console.error(`Error searching ${anime}:`, error);
                    }
                }
                
                res.json({ success: true, data: results });
            } catch (error) {
                res.status(500).json({ success: false, error: error.message });
            }
        });

        this.app.get('/api/health', (req, res) => {
            res.json({ 
                success: true, 
                message: 'Research server is running',
                timestamp: new Date().toISOString()
            });
        });

        // RESEARCH ROUTES - FIXED SUBTITLE HANDLING
        this.app.post('/api/research/stream', async (req, res) => {
            const { magnet, fileIndex = 0, subtitleTrack = 0, audioTrack = 0, researchOptions = {} } = req.body;
            
            console.log('🔬 Research stream requested:', { 
                magnet: magnet ? magnet.substring(0, 100) + '...' : 'NO MAGNET', 
                fileIndex, 
                subtitleTrack, 
                audioTrack 
            });
            
            // Validate magnet link
            if (!magnet || !magnet.startsWith('magnet:')) {
                return res.status(400).json({
                    success: false,
                    error: 'Valid magnet link required for research streaming'
                });
            }
            
            try {
                const result = await this.researchStreamer.startResearchStream(magnet, {
                    fileIndex,
                    subtitleTrack,
                    audioTrack,
                    collectAnalytics: true,
                    trackUserInteractions: true,
                    ...researchOptions
                });

                if (result.success) {
                    console.log('✅ Research stream started successfully');
                } else {
                    console.error('❌ Research stream failed:', result.error);
                }

                res.json(result);
            } catch (error) {
                console.error('Research stream error:', error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });

        // Research stream endpoint - FIXED ERROR HANDLING
        this.app.get('/api/research/stream/:streamId', (req, res) => {
            const { streamId } = req.params;
            const streamInfo = this.researchStreamer.vlcProcesses.get(streamId);

            if (!streamInfo || !streamInfo.file) {
                console.error(`Research stream not found: ${streamId}`);
                return res.status(404).send('Research stream not found or expired');
            }

            const { file } = streamInfo;
            const range = req.headers.range;

            const contentType = this.researchStreamer.getContentType(file.name);
            res.setHeader('Content-Type', contentType);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Access-Control-Allow-Origin', '*');

            if (!range) {
                res.setHeader('Content-Length', file.length);
                const readStream = file.createReadStream();
                
                readStream.on('error', (err) => {
                    console.error('Research stream error:', err.message);
                    if (!res.headersSent) {
                        res.status(500).send('Stream error: ' + err.message);
                    }
                });

                readStream.pipe(res);
                return;
            }

            const positions = range.replace(/bytes=/, '').split('-');
            const start = parseInt(positions[0], 10);
            const end = positions[1] ? parseInt(positions[1], 10) : file.length - 1;
            
            if (start >= file.length) {
                res.status(416).setHeader('Content-Range', `bytes */${file.length}`);
                return res.end();
            }

            const chunksize = (end - start) + 1;
            res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${file.length}`,
                'Content-Length': chunksize
            });

            const streamOptions = { start, end };
            const readStream = file.createReadStream(streamOptions);
            
            readStream.on('error', (err) => {
                console.error('Research range stream error:', err.message);
                if (!res.headersSent) {
                    res.status(500).send('Stream error: ' + err.message);
                }
            });

            readStream.pipe(res);
        });

        // Serve extracted subtitles - FIXED ERROR HANDLING
        this.app.get('/api/research/stream/:streamId/subtitle/:trackIndex', (req, res) => {
            const { streamId, trackIndex } = req.params;
            
            try {
                this.researchStreamer.serveExtractedSubtitle(streamId, parseInt(trackIndex), res);
            } catch (error) {
                console.error('Subtitle serve error:', error);
                res.status(500).json({
                    success: false,
                    error: 'Failed to serve subtitle: ' + error.message
                });
            }
        });

        // Get detailed stream info with subtitle data - ENHANCED
        this.app.get('/api/research/stream/:streamId/detailed-info', (req, res) => {
            const { streamId } = req.params;
            const streamInfo = this.researchStreamer.vlcProcesses.get(streamId);
            
            if (!streamInfo) {
                return res.status(404).json({ 
                    success: false, 
                    error: 'Research stream not found' 
                });
            }

            try {
                const response = {
                    success: true,
                    streamId: streamId,
                    fileName: streamInfo.file.name,
                    availableTracks: streamInfo.availableTracks || { subtitles: [], audio: [] },
                    currentTracks: streamInfo.currentTracks || { subtitle: 0, audio: 0 },
                    extractedSubtitles: streamInfo.extractedSubtitles || [],
                    mode: streamInfo.mode || 'unknown',
                    researchData: this.researchStreamer.getResearchData(streamId)
                };

                console.log(`📊 Research stream info for ${streamId}:`, {
                    subtitles: response.availableTracks.subtitles?.length || 0,
                    audioTracks: response.availableTracks.audio?.length || 0
                });

                res.json(response);
            } catch (error) {
                console.error('Detailed info error:', error);
                res.status(500).json({
                    success: false,
                    error: 'Failed to get stream info: ' + error.message
                });
            }
        });

        // Track change endpoint - ENHANCED
        this.app.post('/api/research/stream/:streamId/tracks', async (req, res) => {
            try {
                const { streamId } = req.params;
                const { subtitleTrack, audioTrack } = req.body;

                console.log(`🔄 Track change request:`, { streamId, subtitleTrack, audioTrack });

                if (subtitleTrack === undefined && audioTrack === undefined) {
                    return res.status(400).json({
                        success: false,
                        error: 'Must provide subtitleTrack or audioTrack'
                    });
                }

                const result = await this.researchStreamer.changeTracks(
                    streamId, 
                    subtitleTrack, 
                    audioTrack
                );

                console.log(`✅ Track change result:`, result);
                res.json(result);
            } catch (error) {
                console.error('Track change API error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });

        // Stream status endpoint - ENHANCED
        this.app.get('/api/research/stream/:streamId/status', (req, res) => {
            try {
                const { streamId } = req.params;
                const status = this.researchStreamer.getStreamStatus(streamId);
                
                if (!status) {
                    return res.status(404).json({ 
                        success: false, 
                        error: 'Research stream not found' 
                    });
                }

                res.json({ 
                    success: true, 
                    status,
                    researchData: this.researchStreamer.getResearchData(streamId) 
                });
            } catch (error) {
                console.error('Status endpoint error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });

        // Stop research stream - ENHANCED
        this.app.delete('/api/research/stream/:streamId', (req, res) => {
            try {
                const { streamId } = req.params;
                console.log(`🛑 Stopping research stream: ${streamId}`);
                
                const result = this.researchStreamer.stopResearchStream(streamId);
                res.json(result);
            } catch (error) {
                console.error('Stop stream error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });

        // Research data endpoints - ENHANCED
        this.app.get('/api/research/data/:streamId', (req, res) => {
            const { streamId } = req.params;
            const researchData = this.researchStreamer.getResearchData(streamId);
            
            if (researchData) {
                res.json({
                    success: true,
                    streamId: streamId,
                    data: researchData,
                    summary: {
                        userInteractions: researchData.userInteractions?.length || 0,
                        errors: researchData.errors?.length || 0,
                        trackChanges: researchData.trackChanges?.length || 0
                    }
                });
            } else {
                res.status(404).json({
                    success: false,
                    error: 'Research data not found for stream ID: ' + streamId
                });
            }
        });

        this.app.post('/api/research/interaction/:streamId', (req, res) => {
            const { streamId } = req.params;
            const { action, data } = req.body;
            
            this.researchStreamer.logUserInteraction(streamId, { action, data });
            
            res.json({ 
                success: true,
                message: 'Interaction logged',
                streamId: streamId,
                action: action,
                timestamp: new Date().toISOString()
            });
        });

        this.app.get('/api/research/all', (req, res) => {
            const allData = this.researchStreamer.getAllResearchData();
            
            res.json({
                success: true,
                totalStreams: allData.length,
                data: allData,
                analytics: {
                    totalInteractions: allData.reduce((sum, stream) => sum + (stream.userInteractions?.length || 0), 0),
                    totalErrors: allData.reduce((sum, stream) => sum + (stream.errors?.length || 0), 0),
                    activeStreams: this.researchStreamer.vlcProcesses.size
                }
            });
        });

        this.app.get('/api/research/stream/:streamId/info', (req, res) => {
            const { streamId } = req.params;
            const researchData = this.researchStreamer.getResearchData(streamId);
            
            if (researchData) {
                res.json({
                    success: true,
                    streamId: streamId,
                    info: {
                        startTime: researchData.vlcStartTime,
                        torrentName: researchData.torrentInfo?.name,
                        userInteractions: researchData.userInteractions?.length || 0,
                        errors: researchData.errors?.length || 0,
                        currentTracks: researchData.currentTracks || {},
                        duration: Date.now() - researchData.vlcStartTime
                    }
                });
            } else {
                res.status(404).json({
                    success: false,
                    error: 'Stream not found'
                });
            }
        });

        // Existing torrent routes - ENHANCED ERROR HANDLING
        this.app.post('/api/stream', async (req, res) => {
            try {
                const { magnet, fileIndex = 0 } = req.body;
                
                if (!magnet || !magnet.startsWith('magnet:')) {
                    return res.status(400).json({
                        success: false,
                        error: 'Valid magnet link required'
                    });
                }
                
                const streamUrl = await this.streamer.createStream(magnet, fileIndex);
                res.json({ success: true, streamUrl });
            } catch (error) {
                console.error('Stream creation error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });

        this.app.get('/api/torrent/:magnet', async (req, res) => {
            try {
                const magnet = decodeURIComponent(req.params.magnet);
                
                if (!magnet.startsWith('magnet:')) {
                    return res.status(400).json({
                        success: false,
                        error: 'Invalid magnet link format'
                    });
                }
                
                const info = await this.streamer.getTorrentInfo(magnet);
                res.json({ success: true, data: info });
            } catch (error) {
                console.error('Torrent info error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });
    }

    setupSmartRoutes() {
        this.enhancedStreamer.setupSmartRoutes(this.app);
        
        // Smart streaming endpoint - ENHANCED
        this.app.post('/api/stream/smart', async (req, res) => {
            try {
                const { magnet, fileIndex = 0, preferredMethod = 'auto' } = req.body;
                
                if (!magnet || !magnet.startsWith('magnet:')) {
                    return res.status(400).json({
                        success: false,
                        error: 'Valid magnet link required for smart streaming'
                    });
                }
                
                console.log(`🎯 Smart stream request:`, { 
                    method: preferredMethod,
                    fileIndex 
                });
                
                const result = await this.enhancedStreamer.createSmartStream(magnet, fileIndex);
                res.json(result);
            } catch (error) {
                console.error('Smart stream error:', error);
                res.status(500).json({ 
                    success: false, 
                    error: error.message 
                });
            }
        });
    }

    setupSocket() {
        this.io.on('connection', (socket) => {
            console.log('Client connected:', socket.id);

            socket.on('stream-progress', (data) => {
                socket.broadcast.emit('progress-update', data);
            });

            socket.on('research-data', (data) => {
                console.log('Research data received:', data);
                socket.broadcast.emit('research-update', data);
            });

            socket.on('disconnect', () => {
                console.log('Client disconnected:', socket.id);
            });
        });
    }

    start(port = 3000) {
        this.server.listen(port, () => {
            console.log(`🔬 Research server running on http://localhost:${port}`);
            console.log('📊 Available Endpoints:');
            console.log('   GET  /api/search                    - Search torrents');
            console.log('   POST /api/stream                    - Standard streaming');
            console.log('   POST /api/stream/smart              - Smart streaming (Auto-selects best method)');
            console.log('   POST /api/research/stream           - Research streaming with subtitle extraction');
            console.log('   GET  /api/torrent/:magnet           - Torrent information');
            console.log('');
            console.log('🎯 Smart Streaming Features:');
            console.log('   • Automatic MKV detection');
            console.log('   • Media server integration (Plex/Jellyfin/Emby)');
            console.log('   • Embedded subtitle support');
            console.log('   • Multiple audio track support');
            console.log('');
            console.log('🔬 Research Features:');
            console.log('   • Subtitle extraction and analysis');
            console.log('   • User interaction tracking');
            console.log('   • Stream analytics collection');
            console.log('   • Anti-piracy pattern detection');
            console.log('');
            console.log('⚠️  FOR RESEARCH PURPOSES ONLY - Anti-Piracy Analysis');
        });
    }
}

const server = new ResearchServer();
server.start();