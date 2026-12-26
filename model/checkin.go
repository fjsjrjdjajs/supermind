package model

import (
	"math/rand"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"gorm.io/gorm"
)

// Checkin records a user's daily check-in.
type Checkin struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId       int    `json:"user_id" gorm:"not null;uniqueIndex:idx_user_checkin_date"`
	CheckinDate  string `json:"checkin_date" gorm:"type:varchar(10);not null;uniqueIndex:idx_user_checkin_date"` // Format: YYYY-MM-DD.
	QuotaAwarded int    `json:"quota_awarded" gorm:"not null"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint"`
}

// CheckinRecord exposes check-in details to the API without sensitive fields.
type CheckinRecord struct {
	CheckinDate  string `json:"checkin_date"`
	QuotaAwarded int    `json:"quota_awarded"`
}

func (Checkin) TableName() string {
	return "checkins"
}

// GetUserCheckinRecords returns the user's check-ins within the given date range.
func GetUserCheckinRecords(userId int, startDate, endDate string) ([]Checkin, error) {
	var records []Checkin
	err := DB.Where("user_id = ? AND checkin_date >= ? AND checkin_date <= ?",
		userId, startDate, endDate).
		Order("checkin_date DESC").
		Find(&records).Error
	return records, err
}

// HasCheckedInToday reports whether the user has checked in today.
func HasCheckedInToday(userId int) (bool, error) {
	today := time.Now().Format("2006-01-02")
	var count int64
	err := DB.Model(&Checkin{}).
		Where("user_id = ? AND checkin_date = ?", userId, today).
		Count(&count).Error
	return count > 0, err
}

// UserCheckin records a check-in and awards quota.
// MySQL and PostgreSQL use a transaction to keep the two operations atomic.
// SQLite uses sequential writes with manual rollback to avoid nested transactions.
func UserCheckin(userId int) (*Checkin, error) {
	setting := operation_setting.EffectiveCheckinSetting()
	if !setting.Enabled {
		return nil, common.NewMessage("Check-in feature is not enabled")
	}

	// Check whether the user has already checked in today.
	hasChecked, err := HasCheckedInToday(userId)
	if err != nil {
		return nil, err
	}
	if hasChecked {
		return nil, common.NewMessage("Already checked in today")
	}

	// Calculate a random quota reward.
	lower, upper := setting.MinQuota, setting.MaxQuota
	quotaAwarded := lower
	if upper > lower {
		// #nosec G404 -- the check-in reward is a game value, not a secret
		quotaAwarded = lower + rand.Intn(upper-lower+1)
	}

	today := time.Now().Format("2006-01-02")
	checkin := &Checkin{
		UserId:       userId,
		CheckinDate:  today,
		QuotaAwarded: quotaAwarded,
		CreatedAt:    time.Now().Unix(),
	}

	// Choose the write strategy for the current database.
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		// Avoid nested transactions on SQLite; undo the check-in manually if needed.
		return userCheckinWithoutTransaction(checkin, userId, quotaAwarded)
	}

	// Use a transaction on MySQL and PostgreSQL so both writes succeed together.
	return userCheckinWithTransaction(checkin, userId, quotaAwarded)
}

// userCheckinWithTransaction records the check-in in a transaction on MySQL and PostgreSQL.
func userCheckinWithTransaction(checkin *Checkin, userId int, quotaAwarded int) (*Checkin, error) {
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Create the check-in record. The unique constraint on (user_id, checkin_date)
		// prevents concurrent requests from checking the user in twice.
		if err := tx.Create(checkin).Error; err != nil {
			return common.NewMessage("Check-in failed, please try again later")
		}

		// Credit the quota in the same transaction.
		if err := increaseUserQuota(tx, userId, quotaAwarded); err != nil {
			return common.NewMessage("Check-in failed: the reward could not be added to the balance")
		}

		return nil
	})

	if err != nil {
		return nil, err
	}

	invalidateCommittedUserQuota(userId)

	return checkin, nil
}

// userCheckinWithoutTransaction records a check-in on SQLite without a transaction.
func userCheckinWithoutTransaction(checkin *Checkin, userId int, quotaAwarded int) (*Checkin, error) {
	// Create the check-in record. The unique constraint on (user_id, checkin_date)
	// prevents concurrent requests from checking the user in twice.
	if err := DB.Create(checkin).Error; err != nil {
		return nil, common.NewMessage("Check-in failed, please try again later")
	}

	// Credit the user's quota.
	// Pass db=true to write directly instead of batching the update.
	if err := IncreaseUserQuota(userId, quotaAwarded, true); err != nil {
		// Undo the check-in if the quota credit fails.
		DB.Delete(checkin)
		return nil, common.NewMessage("Check-in failed: the reward could not be added to the balance")
	}

	return checkin, nil
}

// GetUserCheckinStats returns the user's check-in statistics.
func GetUserCheckinStats(userId int, month string) (map[string]any, error) {
	// Fetch check-ins for the requested month.
	startDate := month + "-01"
	endDate := month + "-31"

	records, err := GetUserCheckinRecords(userId, startDate, endDate)
	if err != nil {
		return nil, err
	}

	// Exclude sensitive fields from the response.
	checkinRecords := make([]CheckinRecord, len(records))
	for i, r := range records {
		checkinRecords[i] = CheckinRecord{
			CheckinDate:  r.CheckinDate,
			QuotaAwarded: r.QuotaAwarded,
		}
	}

	// Check whether the user has checked in today.
	hasCheckedToday, _ := HasCheckedInToday(userId)

	// Fetch the user's lifetime check-in statistics.
	var totalCheckins int64
	var totalQuota int64
	DB.Model(&Checkin{}).Where("user_id = ?", userId).Count(&totalCheckins)
	DB.Model(&Checkin{}).Where("user_id = ?", userId).Select("COALESCE(SUM(quota_awarded), 0)").Scan(&totalQuota)

	return map[string]any{
		"total_quota":      totalQuota,      // Lifetime quota earned from check-ins.
		"total_checkins":   totalCheckins,   // Lifetime check-in count.
		"checkin_count":    len(records),    // Check-ins this month.
		"checked_in_today": hasCheckedToday, // Whether the user has checked in today.
		"records":          checkinRecords,  // This month's records, excluding id and user_id.
	}, nil
}
