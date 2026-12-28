package model

import (
	"errors"
	"strconv"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"

	"gorm.io/gorm"
)

type Redemption struct {
	Id           int            `json:"id"`
	UserId       int            `json:"user_id"`
	Key          string         `json:"key" gorm:"type:char(32);uniqueIndex"`
	Status       int            `json:"status" gorm:"default:1"`
	Name         string         `json:"name" gorm:"index"`
	Quota        int            `json:"quota" gorm:"default:100"`
	CreatedTime  int64          `json:"created_time" gorm:"bigint"`
	RedeemedTime int64          `json:"redeemed_time" gorm:"bigint"`
	Count        int            `json:"count" gorm:"-:all"` // only for api request
	UsedUserId   int            `json:"used_user_id"`
	DeletedAt    gorm.DeletedAt `gorm:"index"`
	ExpiredTime  int64          `json:"expired_time" gorm:"bigint"` // Expiration time; zero means no expiration.
}

func GetAllRedemptions(startIdx int, num int) (redemptions []*Redemption, total int64, err error) {
	// Begin the transaction.
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	// Get the total count.
	err = tx.Model(&Redemption{}).Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Fetch the requested page.
	err = tx.Order("id desc").Limit(num).Offset(startIdx).Find(&redemptions).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Commit the transaction.
	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return redemptions, total, nil
}

func SearchRedemptions(keyword string, status string, startIdx int, num int) (redemptions []*Redemption, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&Redemption{})

	if keyword != "" {
		if id, err := strconv.Atoi(keyword); err == nil {
			query = query.Where("id = ? OR name LIKE ?"+likeEscape, id, likePrefix(keyword))
		} else {
			query = query.Where("name LIKE ?"+likeEscape, likePrefix(keyword))
		}
	}

	if status != "" {
		now := common.GetTimestamp()
		switch status {
		case "expired":
			query = query.Where(
				"status = ? AND expired_time != 0 AND expired_time < ?",
				common.RedemptionCodeStatusEnabled,
				now,
			)
		case strconv.Itoa(common.RedemptionCodeStatusEnabled):
			query = query.Where(
				"status = ? AND (expired_time = 0 OR expired_time >= ?)",
				common.RedemptionCodeStatusEnabled,
				now,
			)
		case strconv.Itoa(common.RedemptionCodeStatusDisabled):
			query = query.Where("status = ?", common.RedemptionCodeStatusDisabled)
		case strconv.Itoa(common.RedemptionCodeStatusUsed):
			query = query.Where("status = ?", common.RedemptionCodeStatusUsed)
		}
	}

	// Get total count
	err = query.Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Get paginated data
	err = query.Order("id desc").Limit(num).Offset(startIdx).Find(&redemptions).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return redemptions, total, nil
}

func GetRedemptionById(id int) (*Redemption, error) {
	if id == 0 {
		return nil, common.NewMessage("ID is empty")
	}
	redemption := Redemption{Id: id}
	err := DB.First(&redemption, "id = ?", id).Error
	return &redemption, err
}

func Redeem(key string, userId int) (quota int, err error) {
	// Codes are generated without whitespace; a pasted code may carry some around it.
	key = strings.TrimSpace(key)
	if key == "" {
		return 0, errors.New("redemption code not provided")
	}
	if userId == 0 {
		return 0, errors.New("invalid user id")
	}
	redemption := &Redemption{}

	keyCol := "`key`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		keyCol = `"key"`
	}
	common.RandomSleep()
	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where(keyCol+" = ?", key).First(redemption).Error
		if err != nil {
			return errors.New("invalid redemption code")
		}
		if redemption.Status != common.RedemptionCodeStatusEnabled {
			return errors.New("redemption code already used")
		}
		if redemption.ExpiredTime != 0 && redemption.ExpiredTime < common.GetTimestamp() {
			return errors.New("redemption code expired")
		}
		// A code is quota its issuer grants, so it follows the rule of direct quota adjustments
		// (AdjustUserQuota): an administrator's code cannot credit an account of the same or a
		// higher role, including the administrator's own. Root's codes credit anyone. Only
		// administrators issue codes, so an issuer whose role is lower now, or whose account is
		// gone, counts as an administrator.
		var accounts []User
		if err := tx.Unscoped().Select("id", "role").Where("id IN ?", []int{redemption.UserId, userId}).Find(&accounts).Error; err != nil {
			return err
		}
		issuerRole, redeemerRole := common.RoleAdminUser, common.RoleGuestUser
		for _, account := range accounts {
			if account.Id == redemption.UserId {
				issuerRole = max(issuerRole, account.Role)
			}
			if account.Id == userId {
				redeemerRole = account.Role
			}
		}
		if issuerRole < common.RoleRootUser && redeemerRole >= issuerRole {
			return errors.New("redemption code issued by an account without a higher role than the redeemer")
		}
		// Codes issued before the limit may still be in circulation. Reject
		// the credit before consuming the code or touching the wallet.
		if err := redemption.ValidateAmount(1); err != nil {
			return err
		}
		// Compare-and-swap on status: only the transaction that flips
		// enabled -> used may credit quota, so a concurrent redeem of the
		// same code loses here even without a row lock (e.g. on SQLite).
		result := tx.Model(&Redemption{}).
			Where("id = ? AND status = ?", redemption.Id, common.RedemptionCodeStatusEnabled).
			Updates(map[string]any{
				"redeemed_time": common.GetTimestamp(),
				"status":        common.RedemptionCodeStatusUsed,
				"used_user_id":  userId,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return errors.New("redemption code already used")
		}
		return creditTopUpQuota(tx, userId, redemption.Quota, nil)
	})
	if err != nil {
		common.SysError(common.LogText("redemption failed: %s", err.Error()))
		return 0, ErrRedeemFailed
	}
	invalidateCommittedUserQuota(userId)
	RecordLog(userId, LogTypeTopup, logger.QuotaMessage("Topped up {{quota}} with a redemption code, code ID {{id}}", map[string]any{"id": redemption.Id}, map[string]int{"quota": redemption.Quota}))
	return redemption.Quota, nil
}

// ValidateAmount checks the entire issue before the first code is created.
// Divide the limit instead of multiplying an untrusted amount by the count.
func (redemption *Redemption) ValidateAmount(count int) error {
	if count <= 0 {
		return common.NewMessage("Redemption code count must be greater than 0")
	}
	if redemption.Quota <= 0 {
		return common.NewMessage("Redemption quota must be positive")
	}
	limit := common.WalletOperationQuotaLimit()
	if redemption.Quota > limit {
		return logger.WalletOperationLimitMessage(limit)
	}
	if redemption.Quota > limit/count {
		return logger.QuotaMessage("The total for all codes cannot exceed {{amount}}.", nil, map[string]int{"amount": limit})
	}
	return nil
}

func (redemption *Redemption) Insert() error {
	if err := redemption.ValidateAmount(1); err != nil {
		return err
	}
	return DB.Create(redemption).Error
}

func (redemption *Redemption) SelectUpdate() error {
	// This can update zero values
	return DB.Model(redemption).Select("redeemed_time", "status").Updates(redemption).Error
}

// UpdateDetails saves the issuer, name, value and expiry of an unused code.
func (redemption *Redemption) UpdateDetails() error {
	if err := redemption.ValidateAmount(1); err != nil {
		return err
	}
	return redemption.updateUnused(common.NewMessage("A used redemption code cannot be edited"), "user_id", "name", "quota", "expired_time")
}

// UpdateStatus saves the issuer and status of a code an administrator enabled or disabled.
// The write applies only while the code is unused: the caller read the code before this
// write, and a redemption in between must not be undone by writing back a status.
func (redemption *Redemption) UpdateStatus() error {
	if redemption.Status == common.RedemptionCodeStatusEnabled {
		if err := redemption.ValidateAmount(1); err != nil {
			return err
		}
	}
	return redemption.updateUnused(common.NewMessage("A used redemption code cannot be enabled or disabled"), "user_id", "status")
}

func (redemption *Redemption) updateUnused(usedError error, fields ...string) error {
	result := DB.Model(&Redemption{}).
		Where("id = ? AND status <> ?", redemption.Id, common.RedemptionCodeStatusUsed).
		Select(fields).Updates(redemption)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected > 0 {
		return nil
	}
	// MySQL counts only changed rows, so no rows can also mean the values were already set.
	var current Redemption
	if err := DB.Select("status").Where("id = ?", redemption.Id).First(&current).Error; err != nil {
		return err
	}
	if current.Status == common.RedemptionCodeStatusUsed {
		return usedError
	}
	return nil
}

func (redemption *Redemption) Delete() error {
	var err = DB.Delete(redemption).Error
	return err
}

func DeleteRedemptionById(id int) (err error) {
	if id == 0 {
		return common.NewMessage("ID is empty")
	}
	redemption := Redemption{Id: id}
	err = DB.Where(redemption).First(&redemption).Error
	if err != nil {
		return err
	}
	return redemption.Delete()
}

type RedemptionCleanupStatus struct {
	HasInvalid   bool  `json:"has_invalid"`
	NextExpiryIn int64 `json:"next_expiry_in"`
}

const invalidRedemptionFilter = "status IN ? OR (status = ? AND expired_time != 0 AND expired_time < ?)"

// GetRedemptionCleanupStatus covers the same codes as DeleteInvalidRedemptions,
// independently of pagination and search. The table still needs the next
// expiry when another code is already eligible for deletion.
func GetRedemptionCleanupStatus(now int64) (RedemptionCleanupStatus, error) {
	var row struct {
		InvalidCount int64
		NextExpiry   *int64
	}
	err := DB.Model(&Redemption{}).
		Select(`COUNT(CASE WHEN `+invalidRedemptionFilter+` THEN 1 END) AS invalid_count,
			MIN(CASE WHEN status = ? AND expired_time >= ? THEN NULLIF(expired_time, 0) END) AS next_expiry`,
			[]int{common.RedemptionCodeStatusUsed, common.RedemptionCodeStatusDisabled}, common.RedemptionCodeStatusEnabled, now,
			common.RedemptionCodeStatusEnabled, now).
		Scan(&row).Error
	if err != nil {
		return RedemptionCleanupStatus{}, err
	}
	result := RedemptionCleanupStatus{HasInvalid: row.InvalidCount != 0}
	if row.NextExpiry != nil {
		// A code is still usable throughout its expiry second.
		result.NextExpiryIn = *row.NextExpiry - now + 1
	}
	return result, nil
}

func DeleteInvalidRedemptions() (int64, error) {
	now := common.GetTimestamp()
	result := DB.Where(invalidRedemptionFilter, []int{common.RedemptionCodeStatusUsed, common.RedemptionCodeStatusDisabled}, common.RedemptionCodeStatusEnabled, now).Delete(&Redemption{})
	return result.RowsAffected, result.Error
}

// BatchDeleteRedemptions soft-deletes the selected codes in one statement.
func BatchDeleteRedemptions(ids []int) (int64, error) {
	if len(ids) == 0 || len(ids) > 1000 {
		return 0, errors.New("select between 1 and 1000 redemption codes")
	}
	for _, id := range ids {
		if id <= 0 {
			return 0, errors.New("redemption IDs must be positive")
		}
	}
	result := DB.Where("id IN ?", ids).Delete(&Redemption{})
	return result.RowsAffected, result.Error
}
