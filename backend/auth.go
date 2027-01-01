package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"golang.org/x/crypto/bcrypt"
)

var username = regexp.MustCompile("^[a-z0-9_]{3,24}$")
var validID = regexp.MustCompile("^[a-f0-9]{32}$")

func token() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }

func (s server) cookie(c *gin.Context, name, value string, days int) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(name, value, days*86400, "/", "", s.secure, true)
}

func (s server) user(c *gin.Context) string {
	sid, _ := c.Cookie("session")
	if !validID.MatchString(sid) {
		return ""
	}
	name, err := s.bus.Get(c.Request.Context(), "session:"+sid).Result()
	if err != nil && !errors.Is(err, redis.Nil) {
		unavailable(c, err)
	}
	return name
}

func (s server) requireUser(c *gin.Context) {
	name := s.user(c)
	if c.IsAborted() {
		return
	}
	if name == "" {
		fail(c, 401, "Please sign in to continue.")
		return
	}
	c.Set("owner", name)
	c.Next()
}

func (s server) me(c *gin.Context) {
	v, _ := c.Cookie("voter")
	if !validID.MatchString(v) {
		s.cookie(c, "voter", token(), 365)
	}
	name := s.user(c)
	if !c.IsAborted() {
		c.JSON(200, gin.H{"name": name})
	}
}

var limitScript = redis.NewScript("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n")

func (s server) allow(c *gin.Context, key string, max int) bool {
	n, err := limitScript.Run(c.Request.Context(), s.bus, []string{"limit:" + key}).Int()
	if err != nil {
		unavailable(c, err)
		return false
	}
	if n > max {
		fail(c, 429, "Too many attempts. Try again in a minute.")
		return false
	}
	return true
}

func (s server) auth(c *gin.Context) {
	var in struct {
		Name     string
		Password string
	}
	if !decode(c, &in) {
		return
	}
	in.Name = strings.ToLower(strings.TrimSpace(in.Name))
	if !username.MatchString(in.Name) || len(in.Password) < 8 || len(in.Password) > 72 || strings.TrimSpace(in.Password) == "" {
		fail(c, 400, "Use a 3–24 character username (letters, numbers, underscores) and an 8–72 byte password.")
		return
	}
	if !s.allow(c, "auth:"+c.ClientIP(), 30) || !s.allow(c, "account:"+in.Name, 10) {
		return
	}
	ctx := c.Request.Context()
	if c.FullPath() == "/api/signup" {
		hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		if err != nil {
			unavailable(c, err)
			return
		}
		_, err = s.users.InsertOne(ctx, bson.M{"_id": in.Name, "hash": hash})
		if mongo.IsDuplicateKeyError(err) {
			fail(c, 409, "That username is taken.")
			return
		}
		if err != nil {
			unavailable(c, err)
			return
		}
	} else {
		var user struct{ Hash []byte }
		err := s.users.FindOne(ctx, bson.M{"_id": in.Name}).Decode(&user)
		if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			unavailable(c, err)
			return
		}
		if err != nil || bcrypt.CompareHashAndPassword(user.Hash, []byte(in.Password)) != nil {
			fail(c, 401, "Incorrect username or password.")
			return
		}
	}
	sid := token()
	if err := s.bus.Set(ctx, "session:"+sid, in.Name, 7*24*time.Hour).Err(); err != nil {
		unavailable(c, err)
		return
	}
	s.cookie(c, "session", sid, 7)
	c.JSON(200, gin.H{"name": in.Name})
}

func (s server) logout(c *gin.Context) {
	sid, _ := c.Cookie("session")
	if err := s.bus.Del(c.Request.Context(), "session:"+sid).Err(); err != nil {
		unavailable(c, err)
		return
	}
	s.cookie(c, "session", "", -1)
	c.Status(204)
}
