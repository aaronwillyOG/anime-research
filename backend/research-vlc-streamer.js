const { spawn } = require('child_process');
const WebTorrent = require('webtorrent');
const fs = require('fs');
const path = require('path');

class ResearchVLCStreamer {
    constructor() {
        this.client = new WebTorrent();
        this.vlcProcesses = new Map();
        this.researchData = new Map();
        this.portCounter = 8080;
        this.tempDir = './temp_subtitles';
        
        // Create temp directory for extracted subtitles
        if (!fs.existsSync(this.tempDir)) {
            fs.mkdirSync(this.tempDir, { recursive: true });
        }
    }

    async startResearchStream(magnetUri, researchOptions = {}) {
        const {
            fileIndex = 0,
            subtitleTrack = 0,
            audioTrack = 0,
            collectAnalytics = true,
            trackUserInteractions = true
        } = researchOptions;

        const streamId = this.generateStreamId();

        try {
            const torrent = this.client.add(magnetUri);
            
            await new Promise((resolve, reject) => {
                torrent.on('ready', resolve);
                torrent.on('error', reject);
                setTimeout(() => reject(new Error('Torrent load timeout')), 30000);
            });

            const file = this.selectVideoFile(torrent.files, fileIndex);
            if (!file) throw new Error('No video file found');

            console.log(`🔬 RESEARCH: Analyzing file: ${file.name}`);
            
            // Extract subtitle information and files
            const subtitleAnalysis = await this.analyzeAndExtractSubtitles(file, streamId);
            
            const availableTracks = {
                subtitles: subtitleAnalysis.tracks,
                audio: await this.analyzeAudioTracks(file)
            };

            this.logResearchData(streamId, {
                type: 'subtitle_analysis',
                data: {
                    file: file.name,
                    hasEmbeddedSubtitles: subtitleAnalysis.hasEmbeddedSubtitles,
                    extractedSubtitles: subtitleAnalysis.extractedCount,
                    availableTracks: availableTracks
                }
            });

            // Store stream info
            this.vlcProcesses.set(streamId, {
                torrent: torrent,
                file: file,
                startTime: Date.now(),
                researchOptions: researchOptions,
                availableTracks: availableTracks,
                currentTracks: {
                    subtitle: subtitleTrack,
                    audio: audioTrack
                },
                extractedSubtitles: subtitleAnalysis.extractedFiles,
                mode: 'webtorrent_with_ffmpeg'
            });

            console.log(`🔬 RESEARCH: Started stream with subtitle extraction`);
            console.log(`   File: ${file.name}`);
            console.log(`   Embedded Subtitles: ${subtitleAnalysis.hasEmbeddedSubtitles}`);
            console.log(`   Extracted: ${subtitleAnalysis.extractedCount} subtitle files`);

            return {
                success: true,
                streamId: streamId,
                streamUrl: `/api/research/stream/${streamId}`,
                research: {
                    streamId: streamId,
                    availableTracks: availableTracks,
                    currentTracks: {
                        subtitle: subtitleTrack,
                        audio: audioTrack
                    },
                    extractedSubtitles: subtitleAnalysis.extractedFiles,
                    startTime: new Date().toISOString(),
                    mode: 'webtorrent_with_ffmpeg'
                }
            };

        } catch (error) {
            console.error('Research stream error:', error);
            return { success: false, error: error.message };
        }
    }

    // Extract subtitles from MKV files using FFmpeg
    async analyzeAndExtractSubtitles(file, streamId) {
        const fileName = file.name.toLowerCase();
        
        // Only process MKV files for embedded subtitles
        if (!fileName.endsWith('.mkv')) {
            console.log('   Not an MKV file, skipping subtitle extraction');
            return {
                hasEmbeddedSubtitles: false,
                extractedCount: 0,
                tracks: [],
                extractedFiles: []
            };
        }

        console.log('   MKV file detected - extracting embedded subtitles...');

        try {
            // First, probe the file to see what subtitle tracks are available
            const probeData = await this.probeMediaFile(file);
            const subtitleTracks = probeData.streams.filter(stream => stream.codec_type === 'subtitle');
            
            console.log(`   Found ${subtitleTracks.length} embedded subtitle tracks`);

            const extractedFiles = [];
            const tracks = [];

            // Extract each subtitle track
            for (let i = 0; i < subtitleTracks.length; i++) {
                const track = subtitleTracks[i];
                const extractedFile = await this.extractSubtitleTrack(file, i, streamId);
                
                if (extractedFile) {
                    extractedFiles.push(extractedFile);
                    tracks.push({
                        id: i,
                        language: track.tags?.language || 'unknown',
                        codec: track.codec_name,
                        format: extractedFile.format,
                        type: 'embedded',
                        extracted: true,
                        url: `/api/research/stream/${streamId}/subtitle/${i}`
                    });
                }
            }

            return {
                hasEmbeddedSubtitles: subtitleTracks.length > 0,
                extractedCount: extractedFiles.length,
                tracks: tracks,
                extractedFiles: extractedFiles
            };

        } catch (error) {
            console.error('   Subtitle extraction failed:', error.message);
            return {
                hasEmbeddedSubtitles: false,
                extractedCount: 0,
                tracks: [],
                extractedFiles: [],
                error: error.message
            };
        }
    }

    // Probe media file to get stream information
    async probeMediaFile(file) {
        return new Promise((resolve, reject) => {
            const tempFile = path.join(this.tempDir, `probe_${Date.now()}.tmp`);
            const writeStream = fs.createWriteStream(tempFile);
            
            file.createReadStream().pipe(writeStream);

            writeStream.on('finish', () => {
                const ffprobe = spawn('ffprobe', [
                    '-v', 'quiet',
                    '-print_format', 'json',
                    '-show_format',
                    '-show_streams',
                    tempFile
                ]);

                let output = '';
                let errorOutput = '';

                ffprobe.stdout.on('data', (data) => {
                    output += data.toString();
                });

                ffprobe.stderr.on('data', (data) => {
                    errorOutput += data.toString();
                });

                ffprobe.on('close', (code) => {
                    // Clean up temp file
                    fs.unlinkSync(tempFile);
                    
                    if (code === 0) {
                        try {
                            const probeData = JSON.parse(output);
                            resolve(probeData);
                        } catch (parseError) {
                            reject(new Error('Failed to parse ffprobe output: ' + parseError.message));
                        }
                    } else {
                        reject(new Error(`FFprobe failed: ${errorOutput}`));
                    }
                });

                ffprobe.on('error', (error) => {
                    if (fs.existsSync(tempFile)) {
                        fs.unlinkSync(tempFile);
                    }
                    reject(new Error(`FFprobe not found or not accessible: ${error.message}`));
                });
            });

            writeStream.on('error', (error) => {
                reject(new Error(`Failed to create temp file: ${error.message}`));
            });
        });
    }

    // Extract specific subtitle track
    async extractSubtitleTrack(file, trackIndex, streamId) {
        return new Promise((resolve, reject) => {
            const tempFile = path.join(this.tempDir, `probe_extract_${Date.now()}.tmp`);
            const writeStream = fs.createWriteStream(tempFile);
            
            file.createReadStream().pipe(writeStream);

            writeStream.on('finish', () => {
                const outputFile = path.join(this.tempDir, `subtitle_${streamId}_${trackIndex}.vtt`);
                
                const ffmpeg = spawn('ffmpeg', [
                    '-i', tempFile,
                    '-map', `0:s:${trackIndex}`,
                    '-c:s', 'webvtt',
                    outputFile,
                    '-y'
                ]);

                let errorOutput = '';

                ffmpeg.stderr.on('data', (data) => {
                    errorOutput += data.toString();
                });

                ffmpeg.on('close', (code) => {
                    // Clean up temp file
                    fs.unlinkSync(tempFile);
                    
                    if (code === 0 && fs.existsSync(outputFile)) {
                        resolve({
                            trackIndex: trackIndex,
                            filePath: outputFile,
                            format: 'vtt'
                        });
                    } else {
                        console.log(`   Failed to extract track ${trackIndex}: ${errorOutput}`);
                        resolve(null);
                    }
                });

                ffmpeg.on('error', (error) => {
                    if (fs.existsSync(tempFile)) {
                        fs.unlinkSync(tempFile);
                    }
                    console.log(`   FFmpeg error for track ${trackIndex}: ${error.message}`);
                    resolve(null);
                });
            });

            writeStream.on('error', (error) => {
                reject(new Error(`Failed to create temp file: ${error.message}`));
            });
        });
    }

    async analyzeAudioTracks(file) {
        return [
            { id: 0, language: 'japanese', codec: 'aac', channels: 'stereo', default: true },
            { id: 1, language: 'english', codec: 'aac', channels: 'stereo', default: false }
        ];
    }

    // Serve extracted subtitles
    serveExtractedSubtitle(streamId, trackIndex, res) {
        const streamInfo = this.vlcProcesses.get(streamId);
        if (!streamInfo || !streamInfo.extractedSubtitles) {
            return res.status(404).send('Subtitle not found');
        }

        const subtitleInfo = streamInfo.extractedSubtitles.find(s => s.trackIndex === trackIndex);
        if (!subtitleInfo || !fs.existsSync(subtitleInfo.filePath)) {
            return res.status(404).send('Subtitle file not found');
        }

        try {
            const subtitleContent = fs.readFileSync(subtitleInfo.filePath, 'utf8');
            res.setHeader('Content-Type', 'text/vtt');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.send(subtitleContent);
        } catch (error) {
            res.status(500).send('Error reading subtitle file');
        }
    }

    async changeTracks(streamId, newSubtitleTrack, newAudioTrack) {
        const streamInfo = this.vlcProcesses.get(streamId);
        if (!streamInfo) {
            throw new Error('Research stream not found');
        }

        console.log(`🔄 Changing tracks for stream ${streamId}:`);
        console.log(`   Subtitle: ${streamInfo.currentTracks.subtitle} → ${newSubtitleTrack}`);
        console.log(`   Audio: ${streamInfo.currentTracks.audio} → ${newAudioTrack}`);

        if (newSubtitleTrack !== undefined) {
            streamInfo.currentTracks.subtitle = newSubtitleTrack;
        }
        if (newAudioTrack !== undefined) {
            streamInfo.currentTracks.audio = newAudioTrack;
        }

        this.logResearchData(streamId, {
            type: 'track_change',
            data: {
                subtitle: newSubtitleTrack,
                audio: newAudioTrack,
                timestamp: new Date().toISOString(),
                success: true,
                note: 'Track selection logged for research'
            }
        });

        return { 
            success: true, 
            currentTracks: streamInfo.currentTracks,
            note: 'Track selection logged for research analysis'
        };
    }

    getStreamStatus(streamId) {
        const streamInfo = this.vlcProcesses.get(streamId);
        if (!streamInfo) {
            return null;
        }

        return {
            streamId: streamId,
            currentTracks: streamInfo.currentTracks,
            availableTracks: streamInfo.availableTracks,
            startTime: streamInfo.startTime,
            researchOptions: streamInfo.researchOptions,
            mode: streamInfo.mode,
            extractedSubtitles: streamInfo.extractedSubtitles?.length || 0
        };
    }

    stopResearchStream(streamId) {
        const streamInfo = this.vlcProcesses.get(streamId);
        if (!streamInfo) {
            return { success: false, error: 'Stream not found' };
        }

        try {
            console.log(`🛑 Stopping research stream: ${streamId}`);
            
            // Clean up extracted subtitle files
            if (streamInfo.extractedSubtitles) {
                streamInfo.extractedSubtitles.forEach(subtitle => {
                    if (fs.existsSync(subtitle.filePath)) {
                        fs.unlinkSync(subtitle.filePath);
                    }
                });
            }
            
            this.vlcProcesses.delete(streamId);
            this.researchData.delete(streamId);
            
            return { success: true, message: 'Research stream stopped' };
            
        } catch (error) {
            console.error('Error stopping research stream:', error);
            return { success: false, error: error.message };
        }
    }

    getContentType(filename) {
        const ext = filename.toLowerCase().split('.').pop();
        const contentTypes = {
            'mp4': 'video/mp4',
            'mkv': 'video/x-matroska', 
            'avi': 'video/x-msvideo',
            'mov': 'video/quicktime',
            'wmv': 'video/x-ms-wmv',
            'flv': 'video/x-flv',
            'webm': 'video/webm'
        };
        return contentTypes[ext] || 'video/mp4';
    }

    setupResearchMonitoring(streamId, vlcProcess, torrent) {
        const researchData = {
            vlcStartTime: Date.now(),
            torrentInfo: {
                name: torrent.name,
                infoHash: torrent.infoHash,
                fileCount: torrent.files.length
            },
            userInteractions: [],
            trackChanges: [],
            errors: [],
            vlcLogs: []
        };

        this.researchData.set(streamId, researchData);

        if (vlcProcess) {
            vlcProcess.stdout.on('data', (data) => {
                const output = data.toString();
                researchData.vlcLogs.push({
                    timestamp: new Date().toISOString(),
                    output: output
                });
            });

            vlcProcess.stderr.on('data', (data) => {
                const error = data.toString();
                researchData.errors.push({
                    timestamp: new Date().toISOString(),
                    error: error
                });
                console.error('VLC Error:', error);
            });
        }
    }

    logResearchData(streamId, data) {
        const research = this.researchData.get(streamId);
        if (research) {
            research.researchLogs = research.researchLogs || [];
            research.researchLogs.push({
                timestamp: new Date().toISOString(),
                ...data
            });
        }
    }

    logUserInteraction(streamId, interaction) {
        const research = this.researchData.get(streamId);
        if (research && research.researchOptions.trackUserInteractions) {
            research.userInteractions.push({
                timestamp: new Date().toISOString(),
                ...interaction
            });
        }
    }

    getResearchData(streamId) {
        return this.researchData.get(streamId) || null;
    }

    getAllResearchData() {
        return Array.from(this.researchData.entries()).map(([id, data]) => ({
            streamId: id,
            ...data
        }));
    }

    getNextPort() {
        return this.portCounter++;
    }

    generateStreamId() {
        return 'research_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    }

    selectVideoFile(files, requestedIndex = 0) {
        const videoFiles = files.filter(file => 
            file.name.match(/\.(mp4|mkv|avi|mov|wmv|flv|webm)$/i)
        );
        return videoFiles[requestedIndex] || files[requestedIndex];
    }
}

module.exports = ResearchVLCStreamer;