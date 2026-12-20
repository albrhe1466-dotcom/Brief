package com.brief.desktop

import android.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

data class McCommandFailure(
    val command: String,
    val statusCode: Int,
    val statusMessage: String
)

data class McExecResult(
    val completed: Int,
    val failedCount: Int,
    val failures: List<McCommandFailure>
)

class MinecraftBridge {
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val wsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    private val pending = ConcurrentHashMap<String, CompletableDeferred<Pair<Int, String>>>()

    @Volatile
    private var serverSocket: ServerSocket? = null
    @Volatile
    private var acceptJob: Job? = null
    @Volatile
    private var clientSocket: Socket? = null
    @Volatile
    private var clientOut: OutputStream? = null
    @Volatile
    var wsPort: Int = 0
        private set
    @Volatile
    var onConnectionChanged: ((Boolean, Int) -> Unit)? = null

    val running = AtomicBoolean(false)
    @Volatile
    var phase: String = "idle"
        private set

    private val allowedCmds = setOf(
        "fill", "setblock", "clone", "summon", "say",
        "title", "tellraw", "gamerule", "tp", "teleport"
    )

    fun isPaired(): Boolean {
        val sock = clientSocket
        return sock != null && !sock.isClosed && sock.isConnected
    }

    fun getAllowedModelsJson(provider: ProviderId): JSONArray {
        val arr = JSONArray()
        fun add(id: String, label: String, speed: String) {
            arr.put(JSONObject().put("id", id).put("label", label).put("speed", speed))
        }
        when (provider) {
            ProviderId.GEMINI -> {
                add("gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", "fast")
                add("gemini-4-hydrogen", "Gemini 4 Hydrogen", "balanced")
                add("gemini-helium", "Gemini Helium", "advanced")
                add("gemini-4-neon", "Gemini 4 Neon", "ultra")
            }
            ProviderId.ANTHROPIC -> {
                add("claude-haiku-5-5", "Claude Haiku 5.5", "fast")
                add("claude-sonnet-5-5", "Claude Sonnet 5.5", "balanced")
                add("claude-opus-5-5", "Claude Opus 5.5", "ultra")
            }
            ProviderId.OPENAI -> {
                add("gpt-6-luna", "GPT-6 Luna", "fast")
                add("gpt-6.1-terra", "GPT-6.1 Terra", "balanced")
                add("gpt-6.2-sol", "GPT-6.2 Sol", "ultra")
            }
            ProviderId.OPENROUTER -> {
                add("google/gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", "fast")
                add("google/gemini-4-hydrogen", "Gemini 4 Hydrogen", "balanced")
                add("google/gemini-helium", "Gemini Helium", "advanced")
                add("google/gemini-4-neon", "Gemini 4 Neon", "ultra")
                add("anthropic/claude-haiku-5-5", "Claude Haiku 5.5", "fast")
                add("anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5", "balanced")
                add("anthropic/claude-opus-5-5", "Claude Opus 5.5", "ultra")
                add("openai/gpt-6-luna", "GPT-6 Luna", "fast")
                add("openai/gpt-6.1-terra", "GPT-6.1 Terra", "balanced")
                add("openai/gpt-6.2-sol", "GPT-6.2 Sol", "ultra")
            }
        }
        return arr
    }

    fun resolveBuilderModel(provider: ProviderId, requested: String): String {
        val list = getAllowedModelsJson(provider)
        val clean = requested.trim()
        for (i in 0 until list.length()) {
            val item = list.optJSONObject(i) ?: continue
            if (item.optString("id") == clean) return clean
        }
        return list.optJSONObject(0)?.optString("id").orEmpty().ifBlank { "gemini-3.5-flash-lite" }
    }

    fun extractBuildSubject(prompt: String): String {
        var s = prompt.replace(Regex("\\s+"), " ").trim()
        if (s.isEmpty() || Regex("^/?(?:connect|wsserver|fill|setblock|summon|clone)\\b", RegexOption.IGNORE_CASE).containsMatchIn(s)) return ""
        s = s
            .replace(Regex("^(?:(?:please|can\\s+you|could\\s+you|i\\s+want\\s+(?:you\\s+)?to|if\\s+you\\s+want\\s+to\\s+(?:put|make|build|do)|make\\s+sure(?:\\s+that)?(?:\\s+he|\\s+it)?|you\\s+need\\s+to|okay|alright|so|now|hey|brief)[,\\s]+)+", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\b(?:i\\s+)?(?:opened|created|made|started)\\s+(?:a\\s+)?new\\s+(?:flat\\s+|creative\\s+|survival\\s+)?world\\b[^.!;?\\n]*", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("\\b(?:in|into|inside)\\s+(?:a\\s+|my\\s+)?new\\s+(?:flat\\s+|creative\\s+|survival\\s+)?world\\b", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("\\s+"), " ").trim()
        val m = Regex("\\b(?:build|create|make(?!\\s+(?:sure|it|them)\\b)|generate|construct|design|replicate|spawn|erect)\\s+(?:me\\s+)?(?:(?:an?\\s+)?(?:exact\\s+)?(?:replica|model)\\s+of\\s+)?(?:this\\s+|that\\s+|a\\s+|an\\s+|the\\s+)?(.+)", RegexOption.IGNORE_CASE).find(s)
        if (m != null) s = m.groupValues[1].trim()
        val cutRe = Regex("\\b(?:with|featuring|including|that\\s+has|which\\s+has|and\\s+(?:then|put|add|make|place)|for\\s+me|right\\s+(?:here|now)|in\\s+minecraft)\\b|[,.;!?]", RegexOption.IGNORE_CASE)
        val cutMatch = cutRe.find(s)
        if (cutMatch != null && cutMatch.range.first > 2) s = s.substring(0, cutMatch.range.first).trim()
        return s.replace(Regex("\\b(?:now|please)\\b", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\bfor\\s+me\\b", RegexOption.IGNORE_CASE), "")
            .replace(Regex("^[\\s,.;:!?]*(?:(?:and|then|this|that|a|an|the)\\s+)+", RegexOption.IGNORE_CASE), "")
            .trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(6).joinToString(" ")
    }

    fun anchorCommandsToOrigin(commands: List<String>, ox: Int, oy: Int, oz: Int): List<String> {
        fun toAbs(tok: String, base: Int): String {
            val t = tok.trim()
            if (!t.startsWith("~")) return t
            val off = if (t.length == 1) 0 else (t.substring(1).toDoubleOrNull()?.toInt() ?: 0)
            return (base + off).toString()
        }
        return commands.map { raw ->
            val parts = raw.trim().split(Regex("\\s+")).toMutableList()
            if (parts.isEmpty()) return@map raw
            val cmd = parts[0].removePrefix("/").lowercase()
            if ((cmd == "fill" || cmd == "clone") && parts.size >= 8) {
                parts[1] = toAbs(parts[1], ox); parts[2] = toAbs(parts[2], oy); parts[3] = toAbs(parts[3], oz)
                parts[4] = toAbs(parts[4], ox); parts[5] = toAbs(parts[5], oy); parts[6] = toAbs(parts[6], oz)
                if (cmd == "clone" && parts.size >= 10) {
                    parts[7] = toAbs(parts[7], ox); parts[8] = toAbs(parts[8], oy); parts[9] = toAbs(parts[9], oz)
                }
                return@map parts.joinToString(" ")
            }
            if ((cmd == "setblock" || cmd == "summon") && parts.size >= 5) {
                val idx = if (cmd == "summon") 2 else 1
                if (parts.size > idx + 2) {
                    parts[idx] = toAbs(parts[idx], ox); parts[idx + 1] = toAbs(parts[idx + 1], oy); parts[idx + 2] = toAbs(parts[idx + 2], oz)
                    return@map parts.joinToString(" ")
                }
            }
            raw
        }
    }

    fun buildPocketSystemPrompt(): String {
        return listOf(
            "You are Brief Builder (Master 3D Voxel & Redstone Architect) for Minecraft Pocket / Bedrock Edition.",
            "Return ONLY executable Minecraft commands, ONE command per line. NO markdown fences, NO explanations, NO numbered lists, NO leading slash (/).",
            "Allowed commands ONLY: fill, setblock, clone, summon, say, title, tellraw, gamerule, tp, teleport, kill (only @e[type=minecart] or @e[type=item]). NEVER output execute, function, give, op, gamemode, or data.",
            "All coordinates MUST use tilde relative offsets (~ ~ ~) starting near ~5 ~0 ~0 along +X or +Z; ground floor is y=0, solid foundation pad at y=-1 (NEVER floating mid-air!).",
            "Use Bedrock/Pocket 1.21+ block names: stone, smooth_stone, minecraft:stone_bricks, minecraft:oak_planks, dark_oak_planks, redstone_block, glass, sea_lantern, glowstone, soul_sand, magma, water, redstone_lamp, stone_button, minecraft:fence_gate [\"open_bit\"=true], bookshelf, chest, crafting_table, furnace, red_carpet, minecraft:standing_sign [\"ground_sign_direction\"=4], minecraft:golden_rail [\"rail_direction\"=1,\"rail_data_bit\"=true].",
            "CRITICAL ARCHITECT RULES:",
            "1) NEVER place rails or minecarts unless user explicitly asks for railways/trains/transit!",
            "2) ALWAYS build solid foundations at y=-1, interior floors, stairs, ceiling lanterns, and furnished rooms (bookshelves, chests, carpets, tables, beds, crafting_table, furnace) for any house/tower/castle/building!",
            "3) For any functional elevator request: build a real dual bubble-column shaft with soul_sand at bottom of UP water column, magma at bottom of DOWN water column, open minecraft:fence_gate [\"open_bit\"=true] waterlocks per floor, stone_button call buttons & redstone_lamp indicators.",
            "4) For real landmarks (Eiffel Tower parabolic arches & observation decks, Burj Khalifa Y-wing setbacks & spire), study any reference photo carefully and build faithful curved tiers & proportions!"
        ).joinToString("\n")
    }

    fun validateCommands(rawText: String): List<String> {
        val valid = mutableListOf<String>()
        val lines = rawText.replace("\r\n", "\n").split('\n')
        val killRe = Regex("^kill\\s+@e\\[[^\\]]*type=(?:minecraft:)?(?:minecart|item)\\b[^\\]]*\\]", RegexOption.IGNORE_CASE)
        val fillRe = Regex("^fill\\s+(~?-?\\d+)\\s+(~?-?\\d+)\\s+(~?-?\\d+)\\s+(~?-?\\d+)\\s+(~?-?\\d+)\\s+(~?-?\\d+)\\s+(.+)$", RegexOption.IGNORE_CASE)
        fun parseTilde(s: String): Int = if (s == "~") 0 else (s.removePrefix("~").toIntOrNull() ?: 0)
        for (rawLine in lines) {
            var line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("```") || line.startsWith("#") || line.startsWith("//")) continue
            if (line.startsWith("/")) line = line.substring(1).trim()
            if (line.isEmpty()) continue
            val first = line.split(Regex("\\s+"), limit = 2)[0].lowercase()
            if (first == "kill") {
                if (!killRe.containsMatchIn(line)) continue
            } else if (!allowedCmds.contains(first)) {
                continue
            }
            if (first == "fill") {
                val fm = fillRe.find(line)
                if (fm != null && fm.groupValues[1].startsWith("~") && fm.groupValues[4].startsWith("~")) {
                    val x1 = parseTilde(fm.groupValues[1]); val y1 = parseTilde(fm.groupValues[2]); val z1 = parseTilde(fm.groupValues[3])
                    val x2 = parseTilde(fm.groupValues[4]); val y2 = parseTilde(fm.groupValues[5]); val z2 = parseTilde(fm.groupValues[6])
                    val blk = fm.groupValues[7].trim()
                    val lx = minOf(x1, x2); val hx = maxOf(x1, x2)
                    val ly = minOf(y1, y2); val hy = maxOf(y1, y2)
                    val lz = minOf(z1, z2); val hz = maxOf(z1, z2)
                    val vol = (hx - lx + 1).toLong() * (hy - ly + 1).toLong() * (hz - lz + 1).toLong()
                    if (vol > 32768L) {
                        var cx = lx
                        while (cx <= hx && valid.size < 25000) {
                            val ex = minOf(hx, cx + 15)
                            var cy = ly
                            while (cy <= hy && valid.size < 25000) {
                                val ey = minOf(hy, cy + 15)
                                var cz = lz
                                while (cz <= hz && valid.size < 25000) {
                                    val ez = minOf(hz, cz + 15)
                                    valid.add("fill ~$cx ~$cy ~$cz ~$ex ~$ey ~$ez $blk")
                                    cz += 16
                                }
                                cy += 16
                            }
                            cx += 16
                        }
                        continue
                    }
                }
            }
            valid.add(line)
            if (valid.size >= 25000) break
        }
        return valid
    }

    fun startServer(preferredPort: Int = 19131): Int {
        val existing = serverSocket
        if (existing != null && !existing.isClosed && wsPort > 0) {
            return wsPort
        }
        for (port in preferredPort..(preferredPort + 9)) {
            val bound = runCatching {
                ServerSocket(port, 50, InetAddress.getByName("0.0.0.0"))
            }.getOrNull() ?: continue
            serverSocket = bound
            wsPort = port
            acceptJob?.cancel()
            acceptJob = ioScope.launch {
                while (!bound.isClosed) {
                    val sock = runCatching { bound.accept() }.getOrNull() ?: break
                    launch { handleClientSocket(sock) }
                }
            }
            return port
        }
        throw RuntimeException("Could not bind Pocket loopback port 19131-19140.")
    }

    private suspend fun handleClientSocket(sock: Socket) {
        try {
            val input = BufferedInputStream(sock.getInputStream())
            val out = sock.getOutputStream()
            val hdrBytes = ByteArrayOutputStream()
            var lastFour = 0
            while (hdrBytes.size() < 8192) {
                val b = input.read()
                if (b == -1) {
                    runCatching { sock.close() }
                    return
                }
                hdrBytes.write(b)
                lastFour = ((lastFour shl 8) or (b and 0xff))
                if (lastFour == 0x0d0a0d0a) break
            }
            val reqHdr = String(hdrBytes.toByteArray(), StandardCharsets.UTF_8)
            var wsKey = ""
            for (ln in reqHdr.split("\r\n")) {
                if (ln.startsWith("Sec-WebSocket-Key:", ignoreCase = true)) {
                    wsKey = ln.substringAfter(":").trim()
                    break
                }
            }
            if (wsKey.isEmpty()) {
                runCatching { sock.close() }
                return
            }
            val acceptDigest = MessageDigest.getInstance("SHA-1")
                .digest((wsKey + wsGuid).toByteArray(StandardCharsets.UTF_8))
            val acceptVal = Base64.encodeToString(acceptDigest, Base64.NO_WRAP)
            val respHdr = "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: $acceptVal\r\n\r\n"
            synchronized(out) {
                out.write(respHdr.toByteArray(StandardCharsets.UTF_8))
                out.flush()
            }

            val prev = clientSocket
            if (prev != null && prev !== sock) {
                runCatching { prev.close() }
            }
            clientSocket = sock
            clientOut = out

            val subObj = JSONObject()
                .put("header", JSONObject()
                    .put("version", 1)
                    .put("requestId", UUID.randomUUID().toString())
                    .put("messageType", "commandRequest")
                    .put("messagePurpose", "subscribe"))
                .put("body", JSONObject().put("eventName", "PlayerMessage"))
            sendWsText(out, subObj.toString())
            runCatching { onConnectionChanged?.invoke(true, wsPort) }

            val fragBuf = ByteArrayOutputStream()
            var fragActive = false
            while (!sock.isClosed) {
                val frame = readWsFrame(input) ?: break
                val opcode = frame.first
                val data = frame.second
                val fin = frame.third
                when {
                    opcode == 0x9 -> sendWsFrame(out, 0xA, data)
                    opcode == 0x8 -> {
                        runCatching { sendWsFrame(out, 0x8, ByteArray(0)) }
                        break
                    }
                    opcode == 0x1 && fin -> handleMessageText(String(data, StandardCharsets.UTF_8))
                    opcode == 0x1 && !fin -> {
                        fragBuf.reset()
                        fragBuf.write(data)
                        fragActive = true
                    }
                    opcode == 0x0 && fragActive -> {
                        fragBuf.write(data)
                        if (fin) {
                            fragActive = false
                            handleMessageText(String(fragBuf.toByteArray(), StandardCharsets.UTF_8))
                            fragBuf.reset()
                        }
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            if (clientSocket === sock) {
                clientSocket = null
                clientOut = null
                runCatching { onConnectionChanged?.invoke(false, wsPort) }
            }
            for ((k, def) in pending) {
                def.complete(-1 to "Minecraft disconnected")
                pending.remove(k)
            }
            runCatching { sock.close() }
        }
    }

    private fun readFullyBytes(input: InputStream, len: Int): ByteArray? {
        val out = ByteArray(len)
        var off = 0
        while (off < len) {
            val n = input.read(out, off, len - off)
            if (n < 0) return null
            off += n
        }
        return out
    }

    private fun readWsFrame(input: InputStream): Triple<Int, ByteArray, Boolean>? {
        val b0 = input.read()
        val b1 = input.read()
        if (b0 < 0 || b1 < 0) return null
        val fin = (b0 and 0x80) != 0
        val opcode = b0 and 0x0f
        val masked = (b1 and 0x80) != 0
        var len = (b1 and 0x7f).toLong()
        if (len == 126L) {
            val ext = readFullyBytes(input, 2) ?: return null
            len = (((ext[0].toInt() and 0xff) shl 8) or (ext[1].toInt() and 0xff)).toLong()
        } else if (len == 127L) {
            val ext = readFullyBytes(input, 8) ?: return null
            var v = 0L
            for (i in 0..7) v = (v shl 8) or (ext[i].toInt() and 0xff).toLong()
            len = v
        }
        if (len < 0L || len > 8L * 1024L * 1024L) return null
        val mask = if (masked) (readFullyBytes(input, 4) ?: return null) else null
        val payload = readFullyBytes(input, len.toInt()) ?: return null
        if (mask != null) {
            for (i in payload.indices) {
                payload[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
            }
        }
        return Triple(opcode, payload, fin)
    }

    private fun sendWsText(out: OutputStream, text: String) {
        sendWsFrame(out, 0x1, text.toByteArray(StandardCharsets.UTF_8))
    }

    private fun sendWsFrame(out: OutputStream, opcode: Int, payload: ByteArray) {
        val len = payload.size
        val header = when {
            len < 126 -> byteArrayOf((0x80 or (opcode and 0x0f)).toByte(), len.toByte())
            len < 65536 -> byteArrayOf(
                (0x80 or (opcode and 0x0f)).toByte(),
                126.toByte(),
                ((len ushr 8) and 0xff).toByte(),
                (len and 0xff).toByte()
            )
            else -> byteArrayOf(
                (0x80 or (opcode and 0x0f)).toByte(),
                127.toByte(),
                0, 0, 0, 0,
                ((len ushr 24) and 0xff).toByte(),
                ((len ushr 16) and 0xff).toByte(),
                ((len ushr 8) and 0xff).toByte(),
                (len and 0xff).toByte()
            )
        }
        synchronized(out) {
            out.write(header)
            if (len > 0) out.write(payload)
            out.flush()
        }
    }

    private fun handleMessageText(txt: String) {
        val obj = runCatching { JSONObject(txt) }.getOrNull() ?: return
        val hdr = obj.optJSONObject("header") ?: return
        if (hdr.optString("messagePurpose") == "commandResponse") {
            val reqId = hdr.optString("requestId")
            val def = pending.remove(reqId) ?: return
            val body = obj.optJSONObject("body")
            val code = body?.optInt("statusCode", 0) ?: 0
            val msg = body?.optString("statusMessage").orEmpty()
            def.complete(code to msg)
        }
    }

    suspend fun sendCommand(commandLine: String, timeoutMs: Long = 10000L): Pair<Int, String> {
        val out = clientOut
        if (out == null || !isPaired()) return -1 to "Not connected to Minecraft Pocket"
        val reqId = UUID.randomUUID().toString()
        val def = CompletableDeferred<Pair<Int, String>>()
        pending[reqId] = def
        val frameJson = JSONObject()
            .put("header", JSONObject()
                .put("version", 1)
                .put("requestId", reqId)
                .put("messageType", "commandRequest")
                .put("messagePurpose", "commandRequest"))
            .put("body", JSONObject()
                .put("version", 1)
                .put("commandLine", commandLine.removePrefix("/"))
                .put("origin", JSONObject().put("type", "player")))
            .toString()
        val writeOk = runCatching { sendWsText(out, frameJson) }.isSuccess
        if (!writeOk) {
            pending.remove(reqId)
            return -1 to "Write failed"
        }
        val res = withTimeoutOrNull(timeoutMs) { def.await() }
        pending.remove(reqId)
        return res ?: (-2 to "Command timeout")
    }

    suspend fun queryPlayerPosition(): Triple<Int, Int, Int>? {
        if (!isPaired()) return null
        val (_, tpMsg) = sendCommand("tp @s ~ ~ ~", 3500L)
        val m = Regex("(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)").find(tpMsg)
        if (m != null) {
            return Triple(
                kotlin.math.floor(m.groupValues[1].toDouble()).toInt(),
                kotlin.math.floor(m.groupValues[2].toDouble()).toInt(),
                kotlin.math.floor(m.groupValues[3].toDouble()).toInt()
            )
        }
        return null
    }

    suspend fun runCommands(
        commands: List<String>,
        onProgress: (completed: Int, total: Int, failed: Int) -> Unit
    ): McExecResult {
        val pos = runCatching { queryPlayerPosition() }.getOrNull()
        val execList = if (pos != null) anchorCommandsToOrigin(commands, pos.first, pos.second, pos.third) else commands
        var completed = 0
        var failed = 0
        val failures = mutableListOf<McCommandFailure>()
        val total = execList.size
        val chunkSize = 6
        var idx = 0
        while (idx < total && running.get()) {
            if (!isPaired()) throw RuntimeException("Minecraft Pocket disconnected mid-build.")
            val end = minOf(total, idx + chunkSize)
            val slice = execList.subList(idx, end)
            val jobs = mutableListOf<CompletableDeferred<McCommandFailure?>>()
            for (cmd in slice) {
                val d = CompletableDeferred<McCommandFailure?>()
                ioScope.launch {
                    var (code, msg) = sendCommand(cmd, 12000L)
                    if (code == -2 && running.get() && isPaired()) {
                        delay(300L)
                        val r2 = sendCommand(cmd, 12000L)
                        code = r2.first; msg = r2.second
                    }
                    if (code == 0) d.complete(null) else d.complete(McCommandFailure(cmd, code, msg))
                }
                jobs.add(d)
                delay(22L)
            }
            for (j in jobs) {
                val fail = j.await()
                completed++
                if (fail != null) {
                    failed++
                    failures.add(fail)
                }
            }
            onProgress(completed, total, failed)
            idx = end
        }
        return McExecResult(completed, failed, failures)
    }

    fun stop() {
        running.set(false)
        phase = "stopped"
    }

    fun commandsToVoxelsJson(commands: List<String>, maxVoxels: Int = 20000): JSONObject {
        val grid = LinkedHashMap<String, String>()
        fun parseCoord(tok: String): Int = tok.trim().removePrefix("~").toDoubleOrNull()?.toInt() ?: 0
        fun cleanBlock(raw: String): String = raw.trim().removePrefix("minecraft:")
            .replace(Regex("\\[[^\\]]*\\]"), "").replace(Regex("\\{[^}]*\\}"), "")
            .split(Regex("\\s+")).firstOrNull()?.lowercase().orEmpty().ifBlank { "stone" }
        for (raw in commands) {
            val parts = raw.trim().removePrefix("/").split(Regex("\\s+"))
            if (parts.isEmpty()) continue
            val cmd = parts[0].lowercase()
            if (cmd == "setblock" && parts.size >= 5) {
                val x = parseCoord(parts[1]); val y = parseCoord(parts[2]); val z = parseCoord(parts[3])
                val blk = cleanBlock(parts.drop(4).joinToString(" "))
                val k = "$x,$y,$z"
                if (blk == "air" || blk == "cave_air") grid.remove(k)
                else if (grid.size < maxVoxels * 2) grid[k] = blk
            } else if (cmd == "fill" && parts.size >= 8) {
                val x1 = parseCoord(parts[1]); val y1 = parseCoord(parts[2]); val z1 = parseCoord(parts[3])
                val x2 = parseCoord(parts[4]); val y2 = parseCoord(parts[5]); val z2 = parseCoord(parts[6])
                val lx = minOf(x1, x2); val hx = maxOf(x1, x2)
                val ly = minOf(y1, y2); val hy = maxOf(y1, y2)
                val lz = minOf(z1, z2); val hz = maxOf(z1, z2)
                if ((hx - lx + 1) * (hy - ly + 1) * (hz - lz + 1) > 18000) continue
                val blk = cleanBlock(parts.drop(7).joinToString(" "))
                val isAir = blk == "air" || blk == "cave_air"
                for (y in ly..hy) for (z in lz..hz) for (x in lx..hx) {
                    val k = "$x,$y,$z"
                    if (isAir) grid.remove(k)
                    else if (grid.size < maxVoxels * 2) grid[k] = blk
                }
            }
        }
        val palette = JSONArray()
        val palMap = HashMap<String, Int>()
        val data = JSONArray()
        for ((k, blk) in grid) {
            if (data.length() >= maxVoxels) break
            val sp = k.split(',')
            val pIdx = palMap[blk] ?: palette.length().also { palMap[blk] = it; palette.put(blk) }
            data.put(JSONArray().put(sp[0].toInt()).put(sp[1].toInt()).put(sp[2].toInt()).put(pIdx))
        }
        return JSONObject().put("palette", palette).put("data", data)
    }

    fun dispose() {
        stop()
        acceptJob?.cancel()
        acceptJob = null
        runCatching { clientSocket?.close() }
        clientSocket = null
        clientOut = null
        runCatching { serverSocket?.close() }
        serverSocket = null
        wsPort = 0
    }
}
