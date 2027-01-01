package main

import (
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

// Subscribe before the initial refresh so racing votes cannot fall in a gap.
func (s server) stream(c *gin.Context) {
	ctx := c.Request.Context()
	// Reject nonexistent poll IDs before allocating long-lived Redis connections.
	err := s.polls.FindOne(ctx, bson.M{"_id": c.Param("id")}, options.FindOne().SetProjection(bson.M{"_id": 1})).Err()
	if errors.Is(err, mongo.ErrNoDocuments) {
		fail(c, 404, "Poll not found.")
		return
	}
	if err != nil {
		unavailable(c, err)
		return
	}
	sub := s.bus.Subscribe(ctx, "poll:"+c.Param("id"))
	defer sub.Close()
	if _, err := sub.Receive(ctx); err != nil {
		unavailable(c, err)
		return
	}
	updates := sub.Channel()
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	c.Header("Content-Type", "text/event-stream")
	c.Header("X-Accel-Buffering", "no")
	for {
		controller := http.NewResponseController(c.Writer)
		controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if _, err := c.Writer.WriteString("data: refresh\n\n"); err != nil {
			return
		}
		c.Writer.Flush()
		controller.SetWriteDeadline(time.Time{})
		select {
		case <-ctx.Done():
			return
		case _, ok := <-updates:
			if !ok {
				return
			}
		case <-heartbeat.C: // Reconcile if a Redis notification was lost.
		}
	}
}
