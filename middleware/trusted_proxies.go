package middleware

import (
	"log"
	"os"

	"github.com/SuperMind/supermind/common"
	"github.com/gin-gonic/gin"
)

func ConfigureTrustedProxies(engine *gin.Engine) error {
	trustedProxies, usedDefaults, err := common.ResolveTrustedProxies(os.Getenv("TRUSTED_PROXIES"))
	if err != nil {
		return err
	}
	if usedDefaults {
		log.Print(common.LogText("WARNING: TRUSTED_PROXIES is unset or blank; trusting forwarded client addresses only from loopback proxies. Behind a reverse proxy on another address (a Docker network, a load balancer), set TRUSTED_PROXIES to that proxy's IP or CIDR, or every client appears as the proxy. Set TRUSTED_PROXIES=none to trust no proxies."))
	}
	return common.ConfigureTrustedProxies(engine, trustedProxies)
}
