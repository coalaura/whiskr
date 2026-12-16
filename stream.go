package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/vmihailenco/msgpack/v5"
)

const (
	ChunkStart         ChunkType = 0
	ChunkID            ChunkType = 1
	ChunkReasoning     ChunkType = 2
	ChunkReasoningType ChunkType = 3
	ChunkText          ChunkType = 4
	ChunkImage         ChunkType = 5
	ChunkTool          ChunkType = 6
	ChunkError         ChunkType = 7
	ChunkUsage         ChunkType = 8
	ChunkEnd           ChunkType = 9
	ChunkAlive         ChunkType = 10
	ChunkAudio         ChunkType = 11
	ChunkRetry         ChunkType = 12
	ChunkCostLimit     ChunkType = 13
	ChunkDone          ChunkType = 14

	streamGrace = 15 * time.Second
	streamToken = "X-Stream-Token"
)

type ChunkType uint8

type Chunk struct {
	Type ChunkType
	Data any
}

type StartChunk struct {
	Iteration int64 `msgpack:"iteration"`
	Total     int64 `msgpack:"total"`
}

type RetryChunk struct {
	Attempt int   `msgpack:"attempt"`
	Total   int   `msgpack:"total"`
	DelayMs int64 `msgpack:"delay_ms"`
}

type CostLimitChunk struct {
	Cost      float64 `msgpack:"cost"`
	Limit     float64 `msgpack:"limit"`
	Iteration int64   `msgpack:"iteration"`
}

type Stream struct {
	ctx      context.Context
	cancel   context.CancelFunc
	token    string
	username string

	mx     sync.Mutex
	base   int
	frames []streamFrame
	reader chan struct{}
}

type streamFrame struct {
	typ  ChunkType
	data []byte
	sent time.Time
}

var streams sync.Map // token -> *Stream

var pool = sync.Pool{
	New: func() any {
		return &bytes.Buffer{}
	},
}

func (s *Stream) WriteChunk(chunk *Chunk) error {
	debugIf(chunk.Type == ChunkError, "error: %v", chunk.Data)

	err := s.ctx.Err()
	if err != nil {
		return err
	}

	frame := streamFrame{typ: chunk.Type}

	if chunk.Data != nil {
		frame.data, err = msgpack.Marshal(chunk.Data)
		if err != nil {
			return err
		}
	}

	s.mx.Lock()
	defer s.mx.Unlock()

	s.frames = append(s.frames, frame)

	select {
	case s.reader <- struct{}{}:
	default:
	}

	return nil
}

func (s *Stream) stop(reader chan struct{}) {
	s.mx.Lock()
	defer s.mx.Unlock()

	// An old connection's grace period must not stop its replacement.
	if reader != nil && reader != s.reader {
		return
	}

	streams.Delete(s.token)
	s.cancel()
	s.frames = nil
}

func (s *Stream) serve(w http.ResponseWriter, r *http.Request, offset int) {
	s.mx.Lock()

	// A cursor past the terminal frame would wait forever for more output.
	maxOffset := s.base + len(s.frames)

	if len(s.frames) > 0 && s.frames[len(s.frames)-1].typ == ChunkDone {
		maxOffset--
	}

	if offset < s.base || offset > maxOffset || s.ctx.Err() != nil {
		s.mx.Unlock()

		w.WriteHeader(http.StatusGone)

		return
	}

	if s.reader != nil {
		close(s.reader)
	}

	reader := make(chan struct{}, 1)
	s.reader = reader

	s.mx.Unlock()

	defer time.AfterFunc(streamGrace, func() {
		s.stop(reader)
	})

	w.Header().Set(streamToken, s.token)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")

	controller := http.NewResponseController(w)

	err := controller.Flush()
	if err != nil {
		return
	}

	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()

	var header [5]byte

	for {
		s.mx.Lock()

		if s.reader != reader || s.ctx.Err() != nil || r.Context().Err() != nil {
			s.mx.Unlock()

			return
		}

		frame := streamFrame{typ: ChunkAlive}

		if offset < s.base+len(s.frames) {
			// Retain a sliding replay window, never evicting unsent frames.
			now := time.Now()

			for s.base < offset && now.Sub(s.frames[0].sent) > streamGrace {
				s.frames[0] = streamFrame{}
				s.frames = s.frames[1:]
				s.base++
			}

			s.frames[offset-s.base].sent = now
			frame = s.frames[offset-s.base]

			offset++

			s.mx.Unlock()
		} else {
			s.mx.Unlock()

			// Heartbeats are connection-local and do not advance the replay cursor.
			select {
			case <-r.Context().Done():
				return
			case <-s.ctx.Done():
				return
			case <-reader:
				continue
			case <-ticker.C:
			}
		}

		header[0] = byte(frame.typ)
		binary.LittleEndian.PutUint32(header[1:], uint32(len(frame.data)))

		_, err = w.Write(header[:])
		if err != nil {
			return
		}

		if len(frame.data) > 0 {
			_, err = w.Write(frame.data)
			if err != nil {
				return
			}
		}

		err = controller.Flush()
		if err != nil || frame.typ == ChunkDone {
			return
		}
	}
}

func GetFreeBuffer() *bytes.Buffer {
	buf := pool.Get().(*bytes.Buffer)

	buf.Reset()

	return buf
}

func NewChunk(typ ChunkType, data any) *Chunk {
	if str, ok := data.(string); ok {
		data = CleanChunk(str)
	} else if err, ok := data.(error); ok {
		data = err.Error()
	}

	return &Chunk{
		Type: typ,
		Data: data,
	}
}

func GetErrorMessage(err error) string {
	return err.Error()
}

func startStream(w http.ResponseWriter, r *http.Request, generate func(context.Context, *Stream)) {
	ctx, cancel := context.WithCancel(context.Background())
	username, _ := settingsUsername(r)

	stream := &Stream{
		ctx:      ctx,
		cancel:   cancel,
		token:    rand.Text(),
		username: username,
	}

	streams.Store(stream.token, stream)

	go func() {
		defer func() {
			failure := recover()
			if failure != nil {
				debug("stream panic: %v", failure)
				stream.WriteChunk(NewChunk(ChunkError, "Stream failed"))
			}

			stream.WriteChunk(NewChunk(ChunkDone, nil))
		}()

		generate(ctx, stream)
	}()

	stream.serve(w, r, 0)
}

func HandleStream(w http.ResponseWriter, r *http.Request) {
	value, ok := streams.Load(r.Header.Get(streamToken))
	username, _ := settingsUsername(r)

	if !ok || value.(*Stream).username != username {
		w.WriteHeader(http.StatusGone)

		return
	}

	stream := value.(*Stream)

	if r.Method == http.MethodDelete {
		stream.stop(nil)

		w.WriteHeader(http.StatusNoContent)

		return
	}

	offset, err := strconv.Atoi(r.Header.Get("X-Stream-Offset"))
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)

		return
	}

	stream.serve(w, r, offset)
}
