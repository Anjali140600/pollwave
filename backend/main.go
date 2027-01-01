package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

type server struct {
	polls, users *mongo.Collection
	bus          *redis.Client
	secure       bool
}

func env(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}

func main() {
	client, err := mongo.Connect(options.Client().ApplyURI(env("MONGO_URI", "mongodb://localhost:27017")).SetTimeout(5 * time.Second))
	if err != nil {
		log.Fatal("Invalid MongoDB configuration")
	}
	cfg, err := redis.ParseURL(env("REDIS_URL", "redis://localhost:6379"))
	if err != nil {
		log.Fatal("Invalid Redis configuration")
	}
	db := client.Database("pollwave")
	s := server{db.Collection("polls"), db.Collection("users"), redis.NewClient(cfg), env("COOKIE_SECURE", "true") == "true"}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	_, err = s.polls.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "owner", Value: 1}, {Key: "created", Value: -1}}})
	if err != nil {
		log.Fatal(err)
	}
	srv := http.Server{Addr: ":" + env("PORT", "8080"), Handler: s.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func (s server) routes() *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())
	r.SetTrustedProxies(nil)
	cross := http.NewCrossOriginProtection()
	r.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Referrer-Policy", "no-referrer")
		c.Header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
		if c.Request.Method == "POST" && (cross.Check(c.Request) != nil || c.GetHeader("X-Pollwave") != "1") {
			fail(c, 403, "Request blocked. Reload the page.")
			return
		}
		c.Next()
	})
	r.Static("/assets", "./dist/assets")
	page := func(c *gin.Context) { c.File("./dist/index.html") }
	r.GET("/", page)
	r.GET("/p/:id", page)
	api := r.Group("/api", func(c *gin.Context) { c.Header("Cache-Control", "no-store"); c.Next() })
	api.GET("/health", func(c *gin.Context) {
		ctx := c.Request.Context()
		if s.bus.Ping(ctx).Err() != nil || s.users.Database().Client().Ping(ctx, nil) != nil {
			fail(c, 503, "Storage unavailable")
			return
		}
		c.JSON(200, gin.H{"ok": true})
	})
	api.GET("/me", s.me)
	api.POST("/signup", s.auth)
	api.POST("/login", s.auth)
	api.POST("/logout", s.logout)
	api.POST("/polls", s.requireUser, s.create)
	api.GET("/polls", s.requireUser, s.list)
	poll := api.Group("/polls/:id", func(c *gin.Context) {
		if !validID.MatchString(c.Param("id")) {
			fail(c, 404, "Poll not found.")
			return
		}
		c.Next()
	})
	poll.GET("", s.get)
	poll.GET("/events", s.stream)
	poll.POST("/vote", s.vote)
	poll.POST("/close", s.requireUser, s.closePoll)
	return r
}

func fail(c *gin.Context, status int, msg string) { c.AbortWithStatusJSON(status, gin.H{"error": msg}) }

func unavailable(c *gin.Context, err error) {
	log.Print(err)
	fail(c, 503, "Service unavailable. Try again shortly.")
}

func decode(c *gin.Context, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 8192))
	d.DisallowUnknownFields()
	if c.ContentType() != "application/json" || d.Decode(v) != nil || !errors.Is(d.Decode(new(any)), io.EOF) {
		fail(c, 400, "Invalid request.")
		return false
	}
	return true
}
