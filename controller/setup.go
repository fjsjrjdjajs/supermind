package controller

import (
	"crypto/rand"
	"crypto/subtle"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

type Setup struct {
	Status       bool   `json:"status"`
	RootInit     bool   `json:"root_init"`
	DatabaseType string `json:"database_type"`
}

type SetupRequest struct {
	Username        string `json:"username"`
	Password        string `json:"password"`
	ConfirmPassword string `json:"confirmPassword"`
	DemoSiteEnabled bool   `json:"DemoSiteEnabled"`
	SetupToken      string `json:"setup_token"`
}

// setupToken authorizes the first-run setup. Whoever submits the setup first
// becomes the root administrator, so the setup must come from someone who can
// read the server's environment or its log, not from whoever reaches the port.
var setupToken string

// InitSetupToken prepares the token POST /api/setup requires while the system
// is not initialized: SETUP_TOKEN when set, otherwise a random token written to
// the server log. Nodes of a multi-node deployment each log their own token
// unless SETUP_TOKEN gives them one.
func InitSetupToken() {
	if setupCompleted() {
		return
	}
	setupToken = strings.TrimSpace(os.Getenv("SETUP_TOKEN"))
	if setupToken != "" {
		common.SysLog(common.LogText("system is not initialized: the setup page asks for the token set in SETUP_TOKEN"))
		return
	}
	setupToken = rand.Text()
	common.SysLog(common.LogText("system is not initialized: open /setup?setup_token=%s to create the administrator account; the token stops working once setup is complete", setupToken))
}

// setupCompleted reports an initialized system. Another node may have run the
// setup after this one started, so until this node sees it the stored setup
// record decides.
func setupCompleted() bool {
	if !constant.Setup.Load() && model.GetSetup() != nil {
		constant.Setup.Store(true)
	}
	return constant.Setup.Load()
}

func GetSetup(c *gin.Context) {
	setup := Setup{
		Status: setupCompleted(),
	}
	if setup.Status {
		c.JSON(200, gin.H{
			"success": true,
			"data":    setup,
		})
		return
	}
	setup.RootInit = model.RootUserExists()
	setup.DatabaseType = string(common.MainDatabaseType())
	c.JSON(200, gin.H{
		"success": true,
		"data":    setup,
	})
}

// setupMutex serializes initialization so concurrent submissions cannot all
// pass the checks below before the first one creates the root account.
var setupMutex sync.Mutex

func PostSetup(c *gin.Context) {
	setupMutex.Lock()
	defer setupMutex.Unlock()

	// Check if setup is already completed
	if setupCompleted() {
		common.ApiErrorT(c, "The system is already initialized")
		return
	}

	// Check if root user already exists
	rootExists := model.RootUserExists()

	var req SetupRequest
	err := c.ShouldBindJSON(&req)
	if err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if setupToken == "" || subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.SetupToken)), []byte(setupToken)) != 1 {
		common.ApiErrorT(c, "Invalid setup token. Find it in the server log or in SETUP_TOKEN.")
		return
	}

	// If root doesn't exist, validate and create admin account
	if !rootExists {
		req.Username = strings.TrimSpace(req.Username)
		if req.Username == "" {
			common.ApiErrorT(c, "Please enter an administrator username")
			return
		}
		if utf8.RuneCountInString(req.Username) > 12 {
			common.ApiErrorT(c, "Username must be {{max}} characters or fewer", map[string]any{"max": 12})
			return
		}
		// Validate password
		if req.Password != req.ConfirmPassword {
			common.ApiErrorT(c, "Passwords do not match")
			return
		}

		if err := common.ValidateNewAccountPassword(req.Password); err != nil {
			c.JSON(200, gin.H{
				"success": false,
				"message": err.Error(),
			})
			return
		}

		// Create root user
		hashedPassword, err := common.HashAccountPassword(req.Password)
		if err != nil {
			common.ApiErrorT(c, "System error: {{error}}", map[string]any{"error": err.Error()})
			return
		}
		rootUser := model.User{
			Username:    req.Username,
			Password:    hashedPassword,
			Role:        common.RoleRootUser,
			Status:      common.UserStatusEnabled,
			DisplayName: "Root User",
			Quota:       100000000,
		}
		err = model.DB.Create(&rootUser).Error
		if err != nil {
			common.ApiErrorT(c, "Failed to create the administrator account: {{error}}", map[string]any{"error": err.Error()})
			return
		}
	}

	// Set operation modes
	operation_setting.DemoSiteEnabled = req.DemoSiteEnabled

	// Save operation modes to database for persistence
	err = model.UpdateOption("DemoSiteEnabled", boolToString(req.DemoSiteEnabled))
	if err != nil {
		common.ApiErrorT(c, "Failed to save the demo site mode setting: {{error}}", map[string]any{"error": err.Error()})
		return
	}

	// Update setup status
	constant.Setup.Store(true)

	setup := model.Setup{
		InitializedAt: time.Now().Unix(),
	}
	err = model.DB.Create(&setup).Error
	if err != nil {
		common.ApiErrorT(c, "Failed to initialize the system: {{error}}", map[string]any{"error": err.Error()})
		return
	}

	common.ApiSuccessT(c, "System initialized successfully", nil)
}

func boolToString(b bool) string {
	if b {
		return "true"
	}
	return "false"
}
