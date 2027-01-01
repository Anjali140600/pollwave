package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

type draft struct {
	Question string   `json:"question"`
	Options  []string `json:"options"`
}

type poll struct {
	ID      string         `bson:"_id" json:"id"`
	Owner   string         `json:"-"`
	Created time.Time      `json:"created"`
	Draft   draft          `bson:",inline" json:"poll"`
	Counts  []int          `json:"counts"`
	Closed  bool           `json:"closed"`
	Version int            `json:"version"`
	Votes   map[string]int `json:"-" bson:"votes,omitempty"`
}

func clean(s string, max int) bool {
	return s != "" && utf8.RuneCountInString(s) <= max && strings.IndexFunc(s, unicode.IsControl) < 0
}

func (d *draft) validate() string {
	d.Question = strings.TrimSpace(d.Question)
	if !clean(d.Question, 160) {
		return "Enter a question up to 160 characters."
	}
	if len(d.Options) < 2 || len(d.Options) > 8 {
		return "Choose between 2 and 8 options."
	}
	seen := map[string]bool{}
	for i, label := range d.Options {
		label = strings.TrimSpace(label)
		d.Options[i] = label
		if !clean(label, 80) {
			return "Each option needs 1–80 characters."
		}
		key := strings.ToLower(label)
		if seen[key] {
			return "Give each option a different name."
		}
		seen[key] = true
	}
	return ""
}

func (s server) create(c *gin.Context) {
	var d draft
	if !decode(c, &d) {
		return
	}
	if msg := d.validate(); msg != "" {
		fail(c, 400, msg)
		return
	}
	owner := c.GetString("owner")
	if !s.allow(c, "create:"+owner, 20) {
		return
	}
	p := poll{ID: token(), Owner: owner, Created: time.Now(), Draft: d, Counts: make([]int, len(d.Options))}
	if _, err := s.polls.InsertOne(c.Request.Context(), p); err != nil {
		unavailable(c, err)
		return
	}
	c.JSON(201, p)
}

func (s server) list(c *gin.Context) {
	ctx := c.Request.Context()
	cur, err := s.polls.Find(ctx, bson.M{"owner": c.GetString("owner")}, options.Find().SetSort(bson.M{"created": -1}).SetProjection(bson.M{"votes": 0}).SetLimit(100))
	if err != nil {
		unavailable(c, err)
		return
	}
	items := []poll{}
	if err := cur.All(ctx, &items); err != nil {
		unavailable(c, err)
		return
	}
	c.JSON(200, items)
}

func voterKey(c *gin.Context) string {
	id, _ := c.Cookie("voter")
	if !validID.MatchString(id) {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(c.Param("id")+id)))
}

func (s server) get(c *gin.Context) {
	name := s.user(c)
	if c.IsAborted() {
		return
	}
	key := voterKey(c)
	var p poll
	projection := bson.M{"votes": 0}
	if key != "" {
		projection = bson.M{"owner": 1, "question": 1, "options": 1, "counts": 1, "closed": 1, "version": 1, "created": 1, "votes." + key: 1}
	}
	err := s.polls.FindOne(c.Request.Context(), bson.M{"_id": c.Param("id")}, options.FindOne().SetProjection(projection)).Decode(&p)
	if errors.Is(err, mongo.ErrNoDocuments) {
		fail(c, 404, "Poll not found. Check the link.")
		return
	}
	if err != nil {
		unavailable(c, err)
		return
	}
	choice, ok := p.Votes[key]
	if !ok {
		choice = -1
	}
	c.JSON(200, gin.H{"data": p, "mine": p.Owner == name, "choice": choice})
}

func (s server) vote(c *gin.Context) {
	var input struct{ Choice *int }
	if !decode(c, &input) {
		return
	}
	if input.Choice == nil || *input.Choice < 0 || *input.Choice >= 8 {
		fail(c, 400, "Invalid choice.")
		return
	}
	key := voterKey(c)
	if key == "" {
		fail(c, 400, "Enable cookies and reload to vote.")
		return
	}
	if !s.allow(c, "vote:"+key, 15) {
		return
	}
	index := *input.Choice
	// The condition and both increments run as one document write.
	filter := bson.M{"votes." + key: bson.M{"$exists": false}, fmt.Sprintf("options.%d", index): bson.M{"$exists": true}}
	update := bson.M{"$inc": bson.M{fmt.Sprintf("counts.%d", index): 1, "version": 1}, "$set": bson.M{"votes." + key: index}}
	s.change(c, filter, update, "Already voted, voting closed, or choice unavailable.")
}

func (s server) closePoll(c *gin.Context) {
	s.change(c, bson.M{"owner": c.GetString("owner")}, bson.M{"$set": bson.M{"closed": true}, "$inc": bson.M{"version": 1}}, "Only the creator can close an open poll.")
}

func (s server) change(c *gin.Context, filter, update bson.M, conflict string) {
	id := c.Param("id")
	filter["_id"] = id
	filter["closed"] = false
	result, err := s.polls.UpdateOne(c.Request.Context(), filter, update)
	if err != nil {
		unavailable(c, err)
		return
	}
	if result.MatchedCount == 0 {
		fail(c, 409, conflict)
		return
	}
	// A disconnected writer should not suppress notifications to other viewers.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := s.bus.Publish(ctx, "poll:"+id, "changed").Err(); err != nil {
		log.Print("notification failed: ", err)
	}
	c.Status(204)
}
