package model

import (
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/relaykit/dto"

	"github.com/bytedance/gopkg/util/gopool"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const UserNameMaxLength = 20

var userSortColumns = map[string]string{
	"id":            "id",
	"username":      "username",
	"quota":         "quota",
	"group":         "group",
	"created_at":    "created_at",
	"last_login_at": "last_login_at",
}

type UserSortOptions struct {
	SortBy    string
	SortOrder string
}

func NewUserSortOptions(sortBy string, sortOrder string) UserSortOptions {
	normalizedSortBy := strings.ToLower(strings.TrimSpace(sortBy))
	normalizedSortOrder := strings.ToLower(strings.TrimSpace(sortOrder))
	if _, ok := userSortColumns[normalizedSortBy]; !ok {
		normalizedSortBy = "id"
		normalizedSortOrder = "desc"
	} else if normalizedSortOrder != "asc" {
		normalizedSortOrder = "desc"
	}

	return UserSortOptions{
		SortBy:    normalizedSortBy,
		SortOrder: normalizedSortOrder,
	}
}

func (options UserSortOptions) Apply(query *gorm.DB) *gorm.DB {
	columnName, ok := userSortColumns[options.SortBy]
	if !ok {
		columnName = "id"
	}
	q := query.Order(clause.OrderByColumn{
		Column: clause.Column{Name: columnName},
		Desc:   options.SortOrder != "asc",
	})
	if columnName != "id" {
		q = q.Order(clause.OrderByColumn{
			Column: clause.Column{Name: "id"},
			Desc:   true,
		})
	}
	return q
}

// User if you add sensitive fields, don't forget to clean them in setupLogin function.
// Otherwise, the sensitive information will be saved on local storage in plain text!
type User struct {
	Id               int                        `json:"id"`
	Username         string                     `json:"username" gorm:"unique;index" validate:"max=20"`
	Password         string                     `json:"password" gorm:"not null;" validate:"min=8,max=128"`
	HasPassword      bool                       `json:"-" gorm:"-:all"`
	OriginalPassword string                     `json:"original_password" gorm:"-:all"` // this field is only for Password change verification, don't save it to database!
	DisplayName      string                     `json:"display_name" gorm:"index" validate:"max=20"`
	Role             int                        `json:"role" gorm:"type:int;default:1"`   // admin, common
	Status           int                        `json:"status" gorm:"type:int;default:1"` // enabled, disabled
	Email            string                     `json:"email" gorm:"index" validate:"max=50"`
	TelegramId       string                     `json:"telegram_id" gorm:"column:telegram_id;index"`
	VerificationCode string                     `json:"verification_code" gorm:"-:all"` // this field is only for Email verification, don't save it to database!
	Quota            int                        `json:"quota" gorm:"type:int;default:0"`
	UsedQuota        int                        `json:"used_quota" gorm:"type:int;default:0;column:used_quota"` // used quota
	RequestCount     int                        `json:"request_count" gorm:"type:int;default:0;"`               // request number
	Group            string                     `json:"group" gorm:"type:varchar(64);default:'default'"`
	AffCode          string                     `json:"aff_code" gorm:"type:varchar(32);column:aff_code;uniqueIndex"`
	AffCount         int                        `json:"aff_count" gorm:"type:int;default:0;column:aff_count"`
	AffQuota         int                        `json:"aff_quota" gorm:"type:int;default:0;column:aff_quota"`           // Remaining referral quota.
	AffHistoryQuota  int                        `json:"aff_history_quota" gorm:"type:int;default:0;column:aff_history"` // Lifetime referral quota earned.
	InviterId        int                        `json:"inviter_id" gorm:"type:int;column:inviter_id;index"`
	DeletedAt        gorm.DeletedAt             `gorm:"index"`
	Setting          string                     `json:"setting" gorm:"type:text;column:setting"`
	Remark           string                     `json:"remark,omitempty" gorm:"type:varchar(255)" validate:"max=255"`
	StripeCustomer   string                     `json:"stripe_customer" gorm:"type:varchar(64);column:stripe_customer;index"`
	CreatedAt        int64                      `json:"created_at" gorm:"autoCreateTime;column:created_at"`
	LastLoginAt      int64                      `json:"last_login_at" gorm:"default:0;column:last_login_at"`
	AuthVersion      int64                      `json:"-" gorm:"type:bigint;not null;default:1;column:auth_version"`
	AdminPermissions map[string]map[string]bool `json:"admin_permissions,omitempty" gorm:"-:all"`
}

func (user *User) ToBaseUser() *UserBase {
	cache := &UserBase{
		Id:          user.Id,
		Group:       user.Group,
		Quota:       user.Quota,
		Status:      user.Status,
		Role:        user.Role,
		Username:    user.Username,
		Setting:     user.Setting,
		Email:       user.Email,
		AuthVersion: user.AuthVersion,
		CacheSchema: userCacheSchemaVersion,
	}
	return cache
}

func (user *User) GetSetting() dto.UserSetting {
	setting := dto.UserSetting{}
	if user.Setting != "" {
		err := common.Unmarshal([]byte(user.Setting), &setting)
		if err != nil {
			common.SysLog(common.LogText("failed to unmarshal setting: %s", err.Error()))
		}
	}
	return setting
}

func (user *User) SetSetting(setting dto.UserSetting) {
	settingBytes, err := common.Marshal(setting)
	if err != nil {
		common.SysLog(common.LogText("failed to marshal setting: %s", err.Error()))
		return
	}
	user.Setting = string(settingBytes)
}

// UpdateUserSetting edits only the settings column, using the current row so
// independent changes to notifications, language and billing can coexist.
func UpdateUserSetting(userID int, edit func(*dto.UserSetting, int) error) error {
	if userID == 0 {
		return common.NewMessage("ID is empty!")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).Select("id", "setting", "role").First(&user, userID).Error; err != nil {
			return err
		}
		settings := user.GetSetting()
		if err := edit(&settings, user.Role); err != nil {
			return err
		}
		value, err := common.Marshal(settings)
		if err != nil {
			return err
		}
		return tx.Model(&user).Update("setting", string(value)).Error
	})
	if err != nil {
		return err
	}
	return PublishUserAuthCache(userID)
}

// CheckUserExistOrDeleted check if user exist or deleted, if not exist, return false, nil, if deleted or exist, return true, nil
func CheckUserExistOrDeleted(username string, email string) (bool, error) {
	var user User

	// err := DB.Unscoped().First(&user, "username = ? or email = ?", username, email).Error
	// check email if empty
	var err error
	email = NormalizeEmail(email)
	// Usernames are compared without letter case on every database, as MySQL's
	// default collation already does; "UserA" must not impersonate "usera".
	username = strings.ToLower(username)
	if email == "" {
		err = DB.Unscoped().First(&user, "LOWER(username) = ?", username).Error
	} else {
		err = DB.Unscoped().First(&user, "LOWER(username) = ? or LOWER(email) = ?", username, email).Error
	}
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// not exist, return false, nil
			return false, nil
		}
		// other error, return false, err
		return false, err
	}
	// exist, return true, nil
	return true, nil
}

func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func emailQuery(tx *gorm.DB, email string) *gorm.DB {
	if tx == nil {
		tx = DB
	}
	return tx.Unscoped().Model(&User{}).Where("LOWER(email) = ?", NormalizeEmail(email))
}

func CountUsersByEmail(email string) (int64, error) {
	email = NormalizeEmail(email)
	if email == "" {
		return 0, nil
	}
	var count int64
	err := emailQuery(DB, email).Count(&count).Error
	return count, err
}

func IsEmailAvailable(email string, excludeUserID int) (bool, error) {
	email = NormalizeEmail(email)
	if email == "" {
		return true, nil
	}
	query := emailQuery(DB, email)
	if excludeUserID > 0 {
		query = query.Where("id <> ?", excludeUserID)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return false, err
	}
	return count == 0, nil
}

func EnsureEmailAvailable(email string, excludeUserID int) error {
	available, err := IsEmailAvailable(email, excludeUserID)
	if err != nil {
		return err
	}
	if !available {
		return ErrEmailAlreadyTaken
	}
	return nil
}

// withNormalizedEmailLock serializes concurrent writers that target the same
// normalized email inside tx, so a "check then write" sequence cannot be raced
// by two transactions. It must be called inside an active transaction; the lock
// is scoped to that transaction and released on commit/rollback.
//
//   - PostgreSQL: transaction-level advisory lock keyed by the normalized email.
//   - MySQL (default REPEATABLE READ): a locking read that takes a next-key/gap
//     lock on the email index, blocking concurrent inserts of the same value.
//   - SQLite: no explicit lock; the single-writer model already serializes the
//     write, so a racing second write fails instead of duplicating.
//
// An empty email is allowed to repeat and needs no serialization.
func withNormalizedEmailLock(tx *gorm.DB, email string, fn func(tx *gorm.DB) error) error {
	if err := lockNormalizedEmail(tx, email); err != nil {
		return err
	}
	return fn(tx)
}

func lockNormalizedEmail(tx *gorm.DB, email string) error {
	email = NormalizeEmail(email)
	if email == "" {
		return nil
	}
	switch {
	case common.UsingMainDatabase(common.DatabaseTypePostgreSQL):
		if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtext(?))", email).Error; err != nil {
			return err
		}
	case common.UsingMainDatabase(common.DatabaseTypeMySQL):
		var ids []int
		if err := tx.Raw("SELECT id FROM users WHERE email = ? FOR UPDATE", email).Scan(&ids).Error; err != nil {
			return err
		}
	}
	return nil
}

type UserListFilters struct {
	Keyword, Group     string
	Role, Status       *int
	ActiveSubscription *bool
	// BelowRole, when positive, keeps only accounts whose role is lower than it.
	BelowRole int
}

type UserListSubscription struct {
	UserId int    `json:"-"`
	Id     int    `json:"id"`
	PlanId int    `json:"plan_id"`
	Title  string `json:"title"`
}

type UserListItem struct {
	User
	ActiveSubscriptions []UserListSubscription `json:"active_subscriptions" gorm:"-"`
	// TwoFAEnabled tells an administrator whether resetting the account's 2FA would do anything.
	TwoFAEnabled bool `json:"twofa_enabled" gorm:"-"`
}

func ListUsers(filters UserListFilters, page *common.PageInfo, order UserSortOptions) ([]UserListItem, int64, error) {
	var users []UserListItem
	var total int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		query := tx.Unscoped().Model(&User{})
		if filters.Keyword != "" {
			like := likeContains(filters.Keyword)
			condition := "username LIKE ?" + likeEscape + " OR LOWER(email) LIKE ?" + likeEscape + " OR display_name LIKE ?" + likeEscape
			args := []any{like, likeContains(NormalizeEmail(filters.Keyword)), like}
			if id, err := strconv.Atoi(filters.Keyword); err == nil {
				condition += " OR id = ?"
				args = append(args, id)
			}
			query = query.Where("("+condition+")", args...)
		}
		if filters.Group != "" {
			query = query.Where(commonGroupCol+" = ?", filters.Group)
		}
		if filters.Role != nil {
			query = query.Where("role = ?", *filters.Role)
		}
		if filters.BelowRole > 0 {
			query = query.Where("role < ?", filters.BelowRole)
		}
		if filters.Status != nil {
			if *filters.Status == -1 {
				query = query.Where("deleted_at IS NOT NULL")
			} else {
				query = query.Where("deleted_at IS NULL AND status = ?", *filters.Status)
			}
		}
		active := tx.Model(&UserSubscription{}).
			Where("user_subscriptions.status = ? AND user_subscriptions.end_time > ?", "active", common.GetTimestamp()).
			Session(&gorm.Session{})
		if filters.ActiveSubscription != nil {
			exists := active.Select("1").Where("user_subscriptions.user_id = users.id")
			if *filters.ActiveSubscription {
				query = query.Where("EXISTS (?)", exists)
			} else {
				query = query.Where("NOT EXISTS (?)", exists)
			}
		}
		if err := query.Count(&total).Error; err != nil {
			return err
		}
		if err := order.Apply(query).Limit(page.GetPageSize()).Offset(page.GetStartIdx()).Omit("password").Find(&users).Error; err != nil {
			return err
		}
		if len(users) == 0 {
			return nil
		}
		ids := make([]int, 0, len(users))
		byID := make(map[int]*UserListItem, len(users))
		for i := range users {
			user := &users[i]
			user.ActiveSubscriptions = []UserListSubscription{}
			ids = append(ids, user.Id)
			byID[user.Id] = user
		}
		var subs []UserListSubscription
		if err := active.Select("user_subscriptions.user_id, user_subscriptions.id, user_subscriptions.plan_id, subscription_plans.title").
			Joins("LEFT JOIN subscription_plans ON subscription_plans.id = user_subscriptions.plan_id").
			Where("user_subscriptions.user_id IN ?", ids).
			Order("user_subscriptions.end_time DESC, user_subscriptions.id DESC").Scan(&subs).Error; err != nil {
			return err
		}
		for _, sub := range subs {
			user := byID[sub.UserId]
			user.ActiveSubscriptions = append(user.ActiveSubscriptions, sub)
		}
		var twoFAUserIDs []int
		if err := tx.Model(&TwoFA{}).Where("user_id IN ? AND is_enabled = ?", ids, true).
			Pluck("user_id", &twoFAUserIDs).Error; err != nil {
			return err
		}
		for _, id := range twoFAUserIDs {
			byID[id].TwoFAEnabled = true
		}
		return nil
	})
	return users, total, err
}

func GetUserById(id int, selectAll bool) (*User, error) {
	if id == 0 {
		return nil, common.NewMessage("ID is empty!")
	}
	user := User{Id: id}
	var err error
	if selectAll {
		err = DB.First(&user, "id = ?", id).Error
	} else {
		err = DB.Omit("password").First(&user, "id = ?", id).Error
	}
	return &user, err
}

// GetSelfUserById reads dashboard profile data and password existence in one
// query. The password hash and management access token are never selected.
func GetSelfUserById(id int) (*User, error) {
	if id == 0 {
		return nil, common.NewMessage("ID is empty!")
	}
	var profile struct {
		User
		HasPassword bool `gorm:"column:has_password"`
	}
	err := DB.Model(&User{}).Select([]string{
		"id", "username", "display_name", "role", "status", "email",
		"telegram_id",
		"group", "quota", "used_quota", "request_count", "aff_code", "aff_count",
		"aff_quota", "aff_history", "inviter_id", "setting",
		"stripe_customer", "auth_version",
		"CASE WHEN password <> '' THEN 1 ELSE 0 END AS has_password",
	}).First(&profile, "id = ?", id).Error
	profile.User.HasPassword = profile.HasPassword
	return &profile.User, err
}

func GetUserIdByAffCode(affCode string) (int, error) {
	if affCode == "" {
		return 0, errors.New("affiliate code is empty")
	}
	var user User
	err := DB.Select("id").First(&user, "aff_code = ?", affCode).Error
	return user.Id, err
}

// DeleteUserById soft-deletes a user and returns how many scoped access tokens
// were deleted with it.
func DeleteUserById(id int) (int64, error) {
	if id == 0 {
		return 0, common.NewMessage("ID is empty!")
	}
	user := User{Id: id}
	return user.Delete()
}

// HardDeleteUserById permanently deletes a user and returns how many scoped
// access tokens were deleted with it.
func HardDeleteUserById(id int) (int64, error) {
	if id == 0 {
		return 0, common.NewMessage("ID is empty!")
	}
	user := User{Id: id}
	return user.HardDelete()
}

func inviteUser(inviterId, reward int) error {
	result := DB.Model(&User{}).Where("id = ?", inviterId).Updates(map[string]any{
		"aff_count":   gorm.Expr("aff_count + ?", 1),
		"aff_quota":   gorm.Expr("aff_quota + ?", reward),
		"aff_history": gorm.Expr("aff_history + ?", reward),
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (user *User) TransferAffQuotaToQuota(quota int) error {
	common.OptionMapRWMutex.RLock()
	perUnit := common.QuotaPerUnit
	common.OptionMapRWMutex.RUnlock()
	if limit := common.WalletOperationLimitForRate(perUnit); quota > limit {
		return logger.WalletOperationLimitMessage(limit)
	}
	// Check the minimum quota for a transfer.
	if float64(quota) < perUnit {
		return logger.QuotaMessage("The minimum transfer is {{min}}", nil, map[string]int{"min": common.QuotaFromFloat(perUnit)})
	}

	// Move the quota in one conditional UPDATE, as creditTopUpQuota does, so the
	// referral balance and the wallet ceiling hold under concurrent writers.
	result := DB.Model(&User{}).
		Where("id = ? AND aff_quota >= ? AND quota <= ?", user.Id, quota, common.MaxWalletQuota-quota).
		Updates(map[string]any{
			"aff_quota": gorm.Expr("aff_quota - ?", quota),
			"quota":     gorm.Expr("quota + ?", quota),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		var current User
		if err := DB.Select("aff_quota").Where("id = ?", user.Id).First(&current).Error; err != nil {
			return err
		}
		if current.AffQuota < quota {
			return common.NewMessage("Not enough referral rewards for this transfer")
		}
		return ErrWalletQuotaLimitExceeded
	}
	invalidateCommittedUserQuota(user.Id)
	return nil
}

func (user *User) prepareForInsert(tx *gorm.DB) error {
	if err := ensureUsernameAvailableWithTx(tx, user.Username, 0); err != nil {
		return err
	}
	user.Email = NormalizeEmail(user.Email)
	if err := ensureEmailAvailableWithTx(tx, user.Email, 0); err != nil {
		return err
	}
	// A stored reward can predate the cap or a change in quota per USD.
	common.OptionMapRWMutex.RLock()
	user.Quota = min(common.QuotaForNewUser, common.WalletOperationLimitForRate(common.QuotaPerUnit))
	common.OptionMapRWMutex.RUnlock()
	if user.Password == "" {
		return nil
	}
	var err error
	user.Password, err = common.HashAccountPassword(user.Password)
	return err
}

// ensureUsernameAvailableWithTx rejects a username that differs from an
// existing (or deleted) account's only by letter case. The unique index still
// catches exact duplicates; it is case-sensitive on SQLite and PostgreSQL.
func ensureUsernameAvailableWithTx(tx *gorm.DB, username string, excludeUserID int) error {
	query := tx.Unscoped().Model(&User{}).Where("LOWER(username) = ?", strings.ToLower(username))
	if excludeUserID > 0 {
		query = query.Where("id <> ?", excludeUserID)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return ErrUsernameTaken
	}
	return nil
}

func ensureEmailAvailableWithTx(tx *gorm.DB, email string, excludeUserID int) error {
	email = NormalizeEmail(email)
	if email == "" {
		return nil
	}
	query := emailQuery(tx, email)
	if excludeUserID > 0 {
		query = query.Where("id <> ?", excludeUserID)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return ErrEmailAlreadyTaken
	}
	return nil
}

func (user *User) Insert(inviterId int) error {
	if err := DB.Transaction(func(tx *gorm.DB) error {
		return withNormalizedEmailLock(tx, user.Email, func(tx *gorm.DB) error {
			if err := user.prepareForInsert(tx); err != nil {
				return err
			}
			user.AffCode = common.GetRandomString(4)

			if user.Setting == "" {
				user.SetSetting(dto.UserSetting{})
			}

			return tx.Create(user).Error
		})
	}); err != nil {
		return err
	}

	user.FinishInsert(inviterId)
	return nil
}

func (user *User) FinishInsert(inviterId int) {
	if user.Quota > 0 {
		RecordLog(user.Id, LogTypeSystem, logger.QuotaMessage("New user sign-up bonus {{quota}}", nil, map[string]int{"quota": user.Quota}))
	}
	if inviterId == 0 {
		return
	}
	common.OptionMapRWMutex.RLock()
	limit := common.WalletOperationLimitForRate(common.QuotaPerUnit)
	inviteeReward := min(common.QuotaForInvitee, limit)
	inviterReward := min(common.QuotaForInviter, limit)
	common.OptionMapRWMutex.RUnlock()
	if inviteeReward > 0 && IncreaseUserQuota(user.Id, inviteeReward, true) == nil {
		RecordLog(user.Id, LogTypeSystem, logger.QuotaMessage("Invitation code bonus {{quota}}", nil, map[string]int{"quota": inviteeReward}))
	}
	if inviterReward > 0 && inviteUser(inviterId, inviterReward) == nil {
		RecordLog(inviterId, LogTypeSystem, logger.QuotaMessage("Bonus for inviting a user {{quota}}", nil, map[string]int{"quota": inviterReward}))
	}
}

// InsertWithTx inserts a new user within an existing transaction.
// This is used for OAuth registration where user creation and binding need to be atomic.
// Logs and inviter rewards are handled after the transaction commits.
func (user *User) InsertWithTx(tx *gorm.DB, inviterId int) error {
	return withNormalizedEmailLock(tx, user.Email, func(tx *gorm.DB) error {
		if err := user.prepareForInsert(tx); err != nil {
			return err
		}
		user.AffCode = common.GetRandomString(4)

		// Initialize the user's settings.
		if user.Setting == "" {
			defaultSetting := dto.UserSetting{}
			user.SetSetting(defaultSetting)
		}

		return tx.Create(user).Error
	})
}

// FinalizeOAuthUserCreation performs post-transaction tasks for OAuth user creation.
// This should be called after the transaction commits successfully.
func (user *User) FinalizeOAuthUserCreation(inviterId int) {
	user.FinishInsert(inviterId)
}

func (user *User) Update(updatePassword bool) error {
	var previousAuthVersion int64
	if err := DB.Model(&User{}).Where("id = ?", user.Id).Select("auth_version").Find(&previousAuthVersion).Error; err != nil {
		return err
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		return user.UpdateWithTx(tx, updatePassword)
	}); err != nil {
		return err
	}
	if err := updateUserCache(*user); err != nil {
		return err
	}
	if user.AuthVersion > previousAuthVersion {
		_, err := RevokeAllUserSessions(user.Id, "user_security_changed")
		return err
	}
	return nil
}

func (user *User) UpdateWithTx(tx *gorm.DB, updatePassword bool) error {
	var err error
	if updatePassword {
		user.Password, err = common.HashAccountPassword(user.Password)
		if err != nil {
			return err
		}
	}
	newUser := *user
	current := User{}
	if err = tx.First(&current, user.Id).Error; err != nil {
		return err
	}
	if newUser.Username != "" && newUser.Username != current.Username {
		if err = ensureUsernameAvailableWithTx(tx, newUser.Username, user.Id); err != nil {
			return err
		}
	}
	// Updates(struct) ignores zero values. Match that behavior when deciding
	// whether this request actually changes authentication-sensitive state;
	// partial self-profile updates intentionally leave role/status/group empty.
	authChanged := (updatePassword && current.Password != newUser.Password) ||
		(newUser.Role != 0 && current.Role != newUser.Role) ||
		(newUser.Status != 0 && current.Status != newUser.Status) ||
		(newUser.Group != "" && current.Group != newUser.Group)
	if authChanged {
		newUser.AuthVersion, err = IncrementUserAuthVersionWithTx(tx, user.Id)
		if err != nil {
			return err
		}
	}
	if err = tx.Model(&current).Omit(
		"quota",
		"used_quota",
		"request_count",
		"aff_count",
		"aff_quota",
		"aff_history",
		"auth_version",
	).Updates(newUser).Error; err != nil {
		return err
	}
	return tx.First(user, user.Id).Error
}

func (user *User) Edit(updatePassword bool) error {
	var previousAuthVersion int64
	if err := DB.Model(&User{}).Where("id = ?", user.Id).Select("auth_version").Find(&previousAuthVersion).Error; err != nil {
		return err
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		return user.EditWithTx(tx, updatePassword)
	}); err != nil {
		return err
	}
	if err := updateUserCache(*user); err != nil {
		return err
	}
	if user.AuthVersion > previousAuthVersion {
		_, err := RevokeAllUserSessions(user.Id, "user_security_changed")
		return err
	}
	return nil
}

// UserEditProfile holds the ordinary fields as they appeared when the editor opened.
type UserEditProfile struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Group       string `json:"group"`
	Remark      string `json:"remark"`
}

func (user *User) EditWithTx(tx *gorm.DB, updatePassword bool) error {
	return user.EditProfileWithTx(tx, updatePassword, nil)
}

func (user *User) EditProfileWithTx(tx *gorm.DB, updatePassword bool, original *UserEditProfile) error {
	var err error
	if updatePassword {
		user.Password, err = common.HashAccountPassword(user.Password)
		if err != nil {
			return err
		}
	}

	current := User{}
	query := tx
	if original != nil {
		query = lockForUpdate(tx)
	}
	if err = query.First(&current, user.Id).Error; err != nil {
		return err
	}

	newUser := *user
	if original != nil {
		// Keep edits committed since the drawer opened. Reject conflicting
		// changes before applying any part of the update, including credentials.
		if current.Role != user.Role {
			return common.NewMessage("This user was changed in another session. Reopen the form and try again.")
		}
		for _, field := range []struct {
			value          *string
			before, stored string
		}{
			{&newUser.Username, original.Username, current.Username},
			{&newUser.DisplayName, original.DisplayName, current.DisplayName},
			{&newUser.Group, original.Group, current.Group},
			{&newUser.Remark, original.Remark, current.Remark},
		} {
			if *field.value == field.before {
				*field.value = field.stored
			} else if field.stored != field.before && field.stored != *field.value {
				return common.NewMessage("This user was changed in another session. Reopen the form and try again.")
			}
		}
	}

	updates := map[string]any{
		"username":     newUser.Username,
		"display_name": newUser.DisplayName,
		"group":        newUser.Group,
		"remark":       newUser.Remark,
	}
	if updatePassword {
		updates["password"] = newUser.Password
	}

	if newUser.Username != current.Username {
		if err = ensureUsernameAvailableWithTx(tx, newUser.Username, user.Id); err != nil {
			return err
		}
	}
	authChanged := (updatePassword && current.Password != newUser.Password) || current.Group != newUser.Group
	if authChanged {
		newUser.AuthVersion, err = IncrementUserAuthVersionWithTx(tx, user.Id)
		if err != nil {
			return err
		}
	}
	if err = tx.Model(&current).Updates(updates).Error; err != nil {
		return err
	}
	return tx.First(user, user.Id).Error
}

func (user *User) ClearBinding(bindingType string) error {
	if user.Id == 0 {
		return errors.New("user id is empty")
	}

	bindingColumnMap := map[string]string{
		"email":    "email",
		"telegram": "telegram_id",
	}

	column, ok := bindingColumnMap[bindingType]
	if !ok {
		return errors.New("invalid binding type")
	}

	if err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", user.Id).Update(column, "").Error; err != nil {
			return err
		}
		if bindingType == ExternalIdentityProviderTelegram {
			return ReleaseExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, user.Id)
		}
		return nil
	}); err != nil {
		return err
	}

	if err := DB.Where("id = ?", user.Id).First(user).Error; err != nil {
		return err
	}

	return updateUserCache(*user)
}

func (user *User) Delete() (int64, error) {
	return user.delete(nil)
}

func DeleteUserForSession(identity AuthSessionIdentity) (int64, error) {
	user := User{Id: identity.UserID}
	return user.delete(&identity)
}

func (user *User) delete(identity *AuthSessionIdentity) (int64, error) {
	if user.Id == 0 {
		return 0, common.NewMessage("ID is empty!")
	}
	var nextAuthVersion int64
	var revokedAccessTokens, removedOverrides int64
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if identity != nil {
			if err := ValidateAuthSessionWithTx(tx, *identity); err != nil {
				return err
			}
			var role int
			if err := tx.Model(&User{}).Where("id = ?", user.Id).Select("role").Scan(&role).Error; err != nil {
				return err
			}
			if role == common.RoleRootUser {
				return ErrCannotDeleteRootUser
			}
		}
		var err error
		nextAuthVersion, err = IncrementUserAuthVersionWithTx(tx, user.Id)
		if err != nil {
			return err
		}
		revokedAccessTokens, err = DeleteUserAccessTokensWithTx(tx, user.Id)
		if err != nil {
			return err
		}
		if removedOverrides, err = deleteUserAuthorizationOverridesWithTx(tx, user.Id); err != nil {
			return err
		}
		if err := deletePlaygroundConversationsWithTx(tx, user.Id); err != nil {
			return err
		}
		return tx.Delete(user).Error
	}); err != nil {
		return 0, err
	}
	if removedOverrides > 0 {
		BumpSyncTopic(SyncTopicAuthz)
	}
	if err := publishCommittedUserAuthVersion(user.Id, nextAuthVersion); err != nil {
		return revokedAccessTokens, err
	}
	if _, err := RevokeAllUserSessions(user.Id, "user_deleted"); err != nil {
		return revokedAccessTokens, err
	}
	return revokedAccessTokens, invalidateUserCache(user.Id)
}

func (user *User) HardDelete() (int64, error) {
	if user.Id == 0 {
		return 0, common.NewMessage("ID is empty!")
	}
	var tokens []Token
	var deletedAuthVersion int64
	var revokedAccessTokens, removedOverrides int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		deletedAuthVersion, err = IncrementUserAuthVersionWithTx(tx, user.Id)
		if err != nil {
			return err
		}
		revokedAccessTokens, err = DeleteUserAccessTokensWithTx(tx, user.Id)
		if err != nil {
			return err
		}
		if common.RedisEnabled {
			if err := tx.Unscoped().Select("id", commonKeyCol).Where("user_id = ?", user.Id).Find(&tokens).Error; err != nil {
				return err
			}
		}
		if err := deleteUserAuthenticationData(tx, user.Id); err != nil {
			return err
		}
		if removedOverrides, err = deleteUserAuthorizationOverridesWithTx(tx, user.Id); err != nil {
			return err
		}
		if err := deletePlaygroundConversationsWithTx(tx, user.Id); err != nil {
			return err
		}
		return tx.Unscoped().Delete(user).Error
	})
	if err != nil {
		return 0, err
	}
	if removedOverrides > 0 {
		BumpSyncTopic(SyncTopicAuthz)
	}
	if err := publishCommittedUserAuthVersion(user.Id, deletedAuthVersion); err != nil {
		common.SysError(common.LogText("failed to publish auth tombstone after hard deleting user %d: %v", user.Id, err))
	}
	if err := invalidateTokensCache(tokens); err != nil {
		common.SysError(common.LogText("failed to invalidate token cache after hard deleting user %d: %v", user.Id, err))
	}
	if err := invalidateUserCache(user.Id); err != nil {
		common.SysError(common.LogText("failed to invalidate user cache after hard deleting user %d: %v", user.Id, err))
	}
	return revokedAccessTokens, nil
}

func deleteUserAuthenticationData(tx *gorm.DB, userId int) error {
	if err := releaseAllExternalIdentitiesWithTx(tx, userId); err != nil {
		return err
	}
	for _, authenticationData := range []any{
		&TwoFABackupCode{},
		&TwoFA{},
		&UserSession{},
		&AuthFlow{},
		&Token{},
	} {
		if err := tx.Unscoped().Where("user_id = ?", userId).Delete(authenticationData).Error; err != nil {
			return err
		}
	}
	return nil
}

// deleteUserAuthorizationOverridesWithTx removes the per-user permission overrides of a deleted
// account (the authorization policies of subject user:<id>, see authz.UserSubject), so they cannot
// apply to whoever later holds the same id. It returns how many it removed; the caller announces
// the change on the authz sync topic after the commit.
func deleteUserAuthorizationOverridesWithTx(tx *gorm.DB, userId int) (int64, error) {
	result := tx.Where("ptype = ? AND v0 = ?", "p", "user:"+strconv.Itoa(userId)).Delete(&CasbinRule{})
	return result.RowsAffected, result.Error
}

// ValidateAndFill check password & user status
func (user *User) ValidateAndFill() error {
	if strings.TrimSpace(user.Username) == "" || user.Password == "" {
		return ErrUserEmptyCredentials
	}
	found, err := FindLoginUser(user.Username)
	if err != nil {
		return err
	}
	if err := VerifyLoginPassword(found, user.Password); err != nil {
		return err
	}
	*user = *found
	return nil
}

// FindLoginUser resolves the account a sign-in identifier (username or email)
// names, so throttling applies to the account rather than to the spelling the
// client typed. Addresses match ignoring letter case. It returns nil without
// an error when no account matches, or when the address names several accounts
// none of which is spelled exactly as typed, so sign-in fails as for a wrong
// password.
func FindLoginUser(identifier string) (*User, error) {
	identifier = strings.TrimSpace(identifier)
	if identifier == "" {
		return nil, nil
	}
	var candidates []User
	err := DB.Where("username = ? OR LOWER(email) = ?", identifier, NormalizeEmail(identifier)).Find(&candidates).Error
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrDatabase, err)
	}
	// An address names its account before a username does: usernames are
	// chosen freely and may look like an address, so one spelled like another
	// person's email must not take over or block that person's sign-in.
	if user, err := selectUserByEmail(candidates, identifier); !errors.Is(err, ErrEmailNotFound) {
		return user, nil
	}
	// Usernames compare as the database collates them (MySQL ignores case),
	// and the unique index leaves at most one such account.
	for i := range candidates {
		if strings.EqualFold(candidates[i].Username, identifier) {
			return &candidates[i], nil
		}
	}
	return nil, nil
}

// loginDummyPasswordHash is compared against when a sign-in names no account
// or one without a password, so those attempts cost the same hashing work as
// a wrong password and response times do not reveal which accounts exist.
var loginDummyPasswordHash = sync.OnceValue(func() string {
	hash, err := common.HashAccountPassword("unused-login-timing-password")
	if err != nil {
		common.SysError(common.LogText("failed to prepare the sign-in timing hash: %s", err.Error()))
	}
	return hash
})

// VerifyLoginPassword checks a sign-in password for the account FindLoginUser
// resolved. Unknown, passwordless and disabled accounts all fail with
// ErrInvalidCredentials after the same password hashing work.
func VerifyLoginPassword(user *User, password string) error {
	if user == nil || user.Password == "" {
		common.ValidatePasswordAndHash(password, loginDummyPasswordHash())
		return ErrInvalidCredentials
	}
	if !common.ValidatePasswordAndHash(password, user.Password) || user.Status != common.UserStatusEnabled {
		return ErrInvalidCredentials
	}
	return nil
}

func (user *User) FillUserById() error {
	if user.Id == 0 {
		return common.NewMessage("ID is empty!")
	}
	DB.Where(User{Id: user.Id}).First(user)
	return nil
}

func (user *User) FillUserByTelegramId() error {
	if user.TelegramId == "" {
		return common.NewMessage("Telegram ID is empty!")
	}
	err := DB.Where(User{TelegramId: user.TelegramId}).First(user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return common.NewMessage("This Telegram account is not linked. Sign in using another method and link it first.")
	}
	return nil
}

func IsEmailAlreadyTaken(email string) bool {
	count, err := CountUsersByEmail(email)
	return err == nil && count > 0
}

// GetUniqueUserByEmail resolves the one account an address names, ignoring
// letter case. See selectUserByEmail for accounts whose addresses differ only
// in case.
func GetUniqueUserByEmail(email string) (*User, error) {
	normalized := NormalizeEmail(email)
	if normalized == "" {
		return nil, ErrEmailNotFound
	}
	var users []User
	if err := DB.Where("LOWER(email) = ?", normalized).Find(&users).Error; err != nil {
		return nil, err
	}
	return selectUserByEmail(users, email)
}

// selectUserByEmail picks the account whose address matches email ignoring
// letter case. Addresses are stored lowercase, but older accounts may differ
// from one another only in case: the one spelled exactly as typed is chosen
// when there is exactly one, and otherwise none is, with ErrEmailAmbiguous.
// The comparison is made here rather than trusted to the database, whose
// collation may also treat accented letters as equal.
func selectUserByEmail(users []User, email string) (*User, error) {
	normalized := NormalizeEmail(email)
	var matched, exact []*User
	for i := range users {
		if users[i].Email == "" || NormalizeEmail(users[i].Email) != normalized {
			continue
		}
		matched = append(matched, &users[i])
		if strings.TrimSpace(users[i].Email) == strings.TrimSpace(email) {
			exact = append(exact, &users[i])
		}
	}
	switch {
	case len(matched) == 0:
		return nil, ErrEmailNotFound
	case len(matched) == 1:
		return matched[0], nil
	case len(exact) == 1:
		return exact[0], nil
	default:
		return nil, ErrEmailAmbiguous
	}
}

func IsTelegramIdAlreadyTaken(telegramId string) bool {
	return DB.Unscoped().Where("telegram_id = ?", telegramId).Find(&User{}).RowsAffected == 1
}

// ResetUserPasswordByEmail recovers an account: it sets a new password, signs
// out every session and deletes every personal access token, so whoever held
// the account before the recovery keeps no credential for it.
func ResetUserPasswordByEmail(email string, password string) error {
	if email == "" || password == "" {
		return common.NewMessage("Email or password is empty!")
	}
	user, err := GetUniqueUserByEmail(email)
	if err != nil {
		return err
	}
	hashedPassword, err := common.HashAccountPassword(password)
	if err != nil {
		return err
	}
	if err = DB.Transaction(func(tx *gorm.DB) error {
		if _, err := IncrementUserAuthVersionWithTx(tx, user.Id); err != nil {
			return err
		}
		if _, err := DeleteUserAccessTokensWithTx(tx, user.Id); err != nil {
			return err
		}
		return tx.Model(&User{}).Where("id = ?", user.Id).Update("password", hashedPassword).Error
	}); err != nil {
		return err
	}
	if err := PublishUserAuthCache(user.Id); err != nil {
		return err
	}
	_, err = RevokeAllUserSessions(user.Id, "password_reset")
	return err
}

func IsAdmin(userId int) bool {
	if userId == 0 {
		return false
	}
	var user User
	err := DB.Where("id = ?", userId).Select("role").Find(&user).Error
	if err != nil {
		common.SysLog(common.LogText("no such user %s", err.Error()))
		return false
	}
	return user.Role >= common.RoleAdminUser
}

// GetUserQuota gets quota from Redis first, falls back to DB if needed
func GetUserQuota(id int, fromDB bool) (quota int, err error) {
	if !fromDB && common.RedisEnabled {
		return getUserQuotaCache(id)
	}
	err = DB.Model(&User{}).Where("id = ?", id).Select("quota").Take(&quota).Error
	if err != nil {
		return 0, err
	}

	return quota, nil
}

// GetUserQuotaSnapshot reads both counters from the same committed row.
// Combining a cached balance with current usage can misstate the total grant.
func GetUserQuotaSnapshot(id int) (quota, usedQuota int, err error) {
	var user User
	err = DB.Select("quota", "used_quota").Where("id = ?", id).Take(&user).Error
	return user.Quota, user.UsedQuota, err
}

func GetUserUsedQuota(id int) (quota int, err error) {
	err = DB.Model(&User{}).Where("id = ?", id).Select("used_quota").Find(&quota).Error
	return quota, err
}

// GetUserGroup gets group from Redis first, falls back to DB if needed
func GetUserGroup(id int, fromDB bool) (group string, err error) {
	defer func() {
		// Update Redis cache asynchronously on successful DB read
		if shouldUpdateRedis(fromDB, err) {
			gopool.Go(func() {
				if err := RefreshUserGroupCache(id); err != nil {
					common.SysLog(common.LogText("failed to update user group cache: %s", err.Error()))
				}
			})
		}
	}()
	if !fromDB && common.RedisEnabled {
		group, err := getUserGroupCache(id)
		if err == nil {
			return group, nil
		}
		// Don't return error - fall through to DB
	}
	fromDB = true
	err = DB.Model(&User{}).Where("id = ?", id).Select(commonGroupCol).Find(&group).Error
	if err != nil {
		return "", err
	}

	return group, nil
}

// GetUserSetting gets setting from Redis first, falls back to DB if needed
func GetUserSetting(id int, fromDB bool) (settingMap dto.UserSetting, err error) {
	var setting string
	defer func() {
		// Update Redis cache asynchronously on successful DB read
		if shouldUpdateRedis(fromDB, err) {
			gopool.Go(func() {
				if err := PublishUserAuthCache(id); err != nil {
					common.SysLog(common.LogText("failed to update user setting cache: %s", err.Error()))
				}
			})
		}
	}()
	if !fromDB && common.RedisEnabled {
		setting, err := getUserSettingCache(id)
		if err == nil {
			return setting, nil
		}
		// Don't return error - fall through to DB
	}
	fromDB = true
	// can be nil setting
	var safeSetting sql.NullString
	err = DB.Model(&User{}).Where("id = ?", id).Select("setting").Find(&safeSetting).Error
	if err != nil {
		return settingMap, err
	}
	if safeSetting.Valid {
		setting = safeSetting.String
	} else {
		setting = ""
	}
	userBase := &UserBase{
		Setting: setting,
	}
	return userBase.GetSetting(), nil
}

// The legacy db flag is retained for callers; wallet writes are always synchronous.
func IncreaseUserQuota(id int, quota int, _ bool) (err error) {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	if err := common.ValidateWalletQuota(quota); err != nil {
		return err
	}
	if err := increaseUserQuota(DB, id, quota); err != nil {
		return err
	}
	invalidateCommittedUserQuota(id)
	return nil
}

func increaseUserQuota(tx *gorm.DB, id int, quota int) (err error) {
	result := tx.Model(&User{}).
		Where("id = ? AND quota <= ?", id, common.MaxWalletQuota-quota).
		Update("quota", gorm.Expr("quota + ?", quota))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 1 {
		return nil
	}
	var count int64
	if err := tx.Model(&User{}).Where("id = ?", id).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return gorm.ErrRecordNotFound
	}
	if quota == 0 { // MySQL reports zero changed rows for an unchanged balance.
		return nil
	}
	return ErrWalletQuotaLimitExceeded
}

func DecreaseUserQuota(id int, quota int, _ bool) (err error) {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	if err := decreaseUserQuota(id, quota); err != nil {
		return err
	}
	invalidateCommittedUserQuota(id)
	return nil
}

func decreaseUserQuota(id int, quota int) error {
	result := DB.Model(&User{}).Where("id = ?", id).Update("quota", gorm.Expr("quota - ?", quota))
	return quotaUpdateError(result, quota != 0)
}

//func GetRootUserEmail() (email string) {
//	DB.Model(&User{}).Where("role = ?", common.RoleRootUser).Select("email").Find(&email)
//	return email
//}

func UpdateUserLastLoginAt(id int) {
	if err := DB.Model(&User{}).Where("id = ?", id).Update("last_login_at", common.GetTimestamp()).Error; err != nil {
		common.SysLog(common.LogText("failed to update user last_login_at: %s", err.Error()))
	}
}

func UpdateUserUsedQuotaAndRequestCount(id int, quota int) {
	if common.BatchUpdateEnabled {
		addNewRecord(BatchUpdateTypeUsedQuota, id, quota)
		addNewRecord(BatchUpdateTypeRequestCount, id, 1)
		return
	}
	_ = updateUserUsedQuotaAndRequestCount(id, quota, 1)
}

// UpdateUserUsedQuota adjusts accumulated usage without changing request count.
func UpdateUserUsedQuota(id int, quota int) {
	if common.BatchUpdateEnabled {
		addNewRecord(BatchUpdateTypeUsedQuota, id, quota)
		return
	}
	if err := DB.Model(&User{}).Where("id = ?", id).Update("used_quota", gorm.Expr("used_quota + ?", quota)).Error; err != nil {
		common.SysLog(common.LogText("failed to update user used quota: %s", err.Error()))
	}
}

func updateUserUsedQuotaAndRequestCount(id int, usedQuota int, requestCount int) error {
	if usedQuota == 0 && requestCount == 0 {
		return nil
	}

	result := DB.Model(&User{}).Where("id = ?", id).Updates(
		map[string]any{
			"used_quota":    gorm.Expr("used_quota + ?", usedQuota),
			"request_count": gorm.Expr("request_count + ?", requestCount),
		},
	)
	if err := quotaUpdateError(result, true); err != nil {
		common.SysLog(common.LogText("failed to update user used quota and request count: %s", err.Error()))
		return err
	}
	return nil
}

// GetUsernameById gets username from Redis first, falls back to DB if needed
func GetUsernameById(id int, fromDB bool) (username string, err error) {
	defer func() {
		// Update Redis cache asynchronously on successful DB read
		if shouldUpdateRedis(fromDB, err) {
			gopool.Go(func() {
				if err := PublishUserAuthCache(id); err != nil {
					common.SysLog(common.LogText("failed to update user name cache: %s", err.Error()))
				}
			})
		}
	}()
	if !fromDB && common.RedisEnabled {
		username, err := getUserNameCache(id)
		if err == nil {
			return username, nil
		}
		// Don't return error - fall through to DB
	}
	fromDB = true
	err = DB.Model(&User{}).Where("id = ?", id).Select("username").Find(&username).Error
	if err != nil {
		return "", err
	}

	return username, nil
}

func RootUserExists() bool {
	var user User
	err := DB.Where("role = ?", common.RoleRootUser).First(&user).Error
	return err == nil
}
