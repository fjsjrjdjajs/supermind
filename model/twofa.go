package model

import (
	"errors"
	"fmt"
	"time"

	"github.com/SuperMind/supermind/common"

	"gorm.io/gorm"
)

// TwoFA stores a user's two-factor authentication settings.
type TwoFA struct {
	Id             int        `json:"id" gorm:"primaryKey"`
	UserId         int        `json:"user_id" gorm:"unique;not null;index"`
	Secret         string     `json:"-" gorm:"type:varchar(255);not null"` // TOTP secret; never exposed to the frontend.
	IsEnabled      bool       `json:"is_enabled"`
	FailedAttempts int        `json:"failed_attempts" gorm:"default:0"`
	LockedUntil    *time.Time `json:"locked_until,omitempty"`
	LastUsedAt     *time.Time `json:"last_used_at,omitempty"`
	// LastTOTPCounter is the latest consumed TOTP time step; codes at or before it are replays.
	LastTOTPCounter int64          `json:"-" gorm:"not null;default:0"`
	CreatedAt       time.Time      `json:"created_at"`
	UpdatedAt       time.Time      `json:"updated_at"`
	DeletedAt       gorm.DeletedAt `json:"-" gorm:"index"`
}

// TwoFABackupCode tracks backup codes and their use.
type TwoFABackupCode struct {
	Id        int            `json:"id" gorm:"primaryKey"`
	UserId    int            `json:"user_id" gorm:"not null;index"`
	CodeHash  string         `json:"-" gorm:"type:varchar(255);not null"` // Backup code hash.
	IsUsed    bool           `json:"is_used"`
	UsedAt    *time.Time     `json:"used_at,omitempty"`
	CreatedAt time.Time      `json:"created_at"`
	DeletedAt gorm.DeletedAt `json:"-" gorm:"index"`
}

// GetTwoFAByUserId returns the user's two-factor authentication settings.
func GetTwoFAByUserId(userId int) (*TwoFA, error) {
	if userId == 0 {
		return nil, errors.New("user ID is empty")
	}

	var twoFA TwoFA
	err := DB.Where("user_id = ?", userId).First(&twoFA).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil // nil means the user has not set up two-factor authentication.
		}
		return nil, err
	}

	return &twoFA, nil
}

func (t *TwoFA) updateUsageState() error {
	if t.Id == 0 {
		return errors.New("2FA record ID is empty")
	}
	return DB.Model(&TwoFA{}).Where("id = ?", t.Id).Updates(map[string]any{
		"failed_attempts": t.FailedAttempts,
		"locked_until":    t.LockedUntil,
		"last_used_at":    t.LastUsedAt,
	}).Error
}

// ResetFailedAttempts resets the failed attempt count.
func (t *TwoFA) ResetFailedAttempts() error {
	t.FailedAttempts = 0
	t.LockedUntil = nil
	return t.updateUsageState()
}

// ErrTwoFALocked reports that failed attempts locked two-factor verification.
var ErrTwoFALocked = errors.New("two-factor verification is locked after too many failed attempts")

// reserveVerificationAttempt counts one verification attempt before the code is
// checked, under a row lock, so concurrent guesses cannot check more codes than
// MaxFailAttempts within a lockout window. It returns ErrTwoFALocked while the
// lockout is active. A successful verification resets the count.
func (t *TwoFA) reserveVerificationAttempt() error {
	if t.Id == 0 {
		return errors.New("2FA record ID is empty")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var current TwoFA
		if err := lockForUpdate(tx).Select("id", "failed_attempts", "locked_until").First(&current, t.Id).Error; err != nil {
			return err
		}

		now := time.Now()
		if current.LockedUntil != nil && now.Before(*current.LockedUntil) {
			t.FailedAttempts = current.FailedAttempts
			t.LockedUntil = current.LockedUntil
			return ErrTwoFALocked
		}

		nextFailedAttempts := current.FailedAttempts + 1
		if current.LockedUntil != nil {
			// The previous lockout has expired, so this attempt starts a new window.
			nextFailedAttempts = 1
		}
		var nextLockedUntil *time.Time
		if nextFailedAttempts >= common.MaxFailAttempts {
			lockUntil := now.Add(time.Duration(common.LockoutDuration) * time.Second)
			nextLockedUntil = &lockUntil
		}

		// The compare-and-set also guards SQLite, where lockForUpdate adds no lock.
		result := tx.Model(&TwoFA{}).
			Where("id = ? AND failed_attempts = ?", current.Id, current.FailedAttempts).
			Updates(map[string]any{
				"failed_attempts": nextFailedAttempts,
				"locked_until":    nextLockedUntil,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return errors.New("conflicting updates to the 2FA failure count, please retry")
		}

		t.FailedAttempts = nextFailedAttempts
		t.LockedUntil = nextLockedUntil
		return nil
	})
}

// IncrementFailedAttempts records a failed attempt. A failure during an active
// lockout neither counts nor extends it.
func (t *TwoFA) IncrementFailedAttempts() error {
	if err := t.reserveVerificationAttempt(); err != nil && !errors.Is(err, ErrTwoFALocked) {
		return err
	}
	return nil
}

// IsLocked reports whether the account is locked.
func (t *TwoFA) IsLocked() bool {
	if t.LockedUntil == nil {
		return false
	}
	return time.Now().Before(*t.LockedUntil)
}

func replaceBackupCodesWithTx(tx *gorm.DB, userId int, codes []string) error {
	if err := tx.Where("user_id = ?", userId).Delete(&TwoFABackupCode{}).Error; err != nil {
		return err
	}
	for _, code := range codes {
		hashedCode, err := common.HashBackupCode(code)
		if err != nil {
			return err
		}
		if err := tx.Create(&TwoFABackupCode{UserId: userId, CodeHash: hashedCode, IsUsed: false}).Error; err != nil {
			return err
		}
	}
	return nil
}

// ReplaceBackupCodesWithAuthVersion atomically replaces the factor's recovery
// credentials and advances the user's authentication version.
func ReplaceBackupCodesWithAuthVersion(userId int, codes []string) error {
	return replaceBackupCodesWithAuthVersion(userId, codes, nil)
}

func ReplaceBackupCodesForSession(identity AuthSessionIdentity, codes []string) error {
	return replaceBackupCodesWithAuthVersion(identity.UserID, codes, &identity)
}

func replaceBackupCodesWithAuthVersion(userId int, codes []string, identity *AuthSessionIdentity) error {
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if identity != nil {
			if err := ValidateAuthSessionWithTx(tx, *identity); err != nil {
				return err
			}
		} else if err := lockForUpdate(tx).Select("id").First(&User{}, userId).Error; err != nil {
			return err
		}
		var enabled TwoFA
		if err := lockForUpdate(tx).Where("user_id = ? AND is_enabled = ?", userId, true).First(&enabled).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTwoFANotEnabled
			}
			return err
		}
		if _, err := IncrementUserAuthVersionWithTx(tx, userId); err != nil {
			return err
		}
		if _, err := DeleteOtherUserAccessTokensWithTx(tx, userId, identity); err != nil {
			return err
		}
		return replaceBackupCodesWithTx(tx, userId, codes)
	}); err != nil {
		return err
	}
	return PublishUserAuthCache(userId)
}

// ValidateBackupCode verifies and consumes a backup code.
func ValidateBackupCode(userId int, code string) (bool, error) {
	if !common.ValidateBackupCode(code) {
		return false, errors.New("the verification code or backup code is incorrect")
	}

	normalizedCode := common.NormalizeBackupCode(code)

	// Look up unused backup codes.
	var backupCodes []TwoFABackupCode
	if err := DB.Where("user_id = ? AND is_used = false", userId).Find(&backupCodes).Error; err != nil {
		return false, err
	}

	// Verify the backup code.
	for _, bc := range backupCodes {
		if common.ValidatePasswordAndHash(normalizedCode, bc.CodeHash) {
			now := time.Now()
			result := DB.Model(&TwoFABackupCode{}).
				Where("id = ? AND is_used = ?", bc.Id, false).
				Updates(map[string]any{
					"is_used": true,
					"used_at": now,
				})
			if result.Error != nil {
				return false, result.Error
			}
			return result.RowsAffected == 1, nil
		}
	}

	return false, nil
}

// GetUnusedBackupCodeCount returns the number of unused backup codes.
func GetUnusedBackupCodeCount(userId int) (int, error) {
	var count int64
	err := DB.Model(&TwoFABackupCode{}).Where("user_id = ? AND is_used = false", userId).Count(&count).Error
	return int(count), err
}

// DisableTwoFAWithAuthVersion atomically removes the factor and invalidates
// every access token issued against the previous security configuration.
func DisableTwoFAWithAuthVersion(userId int) error {
	return disableTwoFAWithAuthVersion(userId, nil)
}

func DisableTwoFAForSession(identity AuthSessionIdentity) error {
	return disableTwoFAWithAuthVersion(identity.UserID, &identity)
}

func disableTwoFAWithAuthVersion(userId int, identity *AuthSessionIdentity) error {
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if identity != nil {
			if err := ValidateAuthSessionWithTx(tx, *identity); err != nil {
				return err
			}
		} else if err := lockForUpdate(tx).Select("id").First(&User{}, userId).Error; err != nil {
			return err
		}
		var twoFA TwoFA
		if err := lockForUpdate(tx).Where("user_id = ? AND is_enabled = ?", userId, true).First(&twoFA).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTwoFANotEnabled
			}
			return err
		}
		if _, err := IncrementUserAuthVersionWithTx(tx, userId); err != nil {
			return err
		}
		if _, err := DeleteOtherUserAccessTokensWithTx(tx, userId, identity); err != nil {
			return err
		}
		if err := tx.Unscoped().Where("user_id = ?", userId).Delete(&TwoFABackupCode{}).Error; err != nil {
			return err
		}
		return tx.Unscoped().Delete(&twoFA).Error
	}); err != nil {
		return err
	}
	return PublishUserAuthCache(userId)
}

// ValidateTOTPAndUpdateUsage verifies a TOTP code and records the attempt.
// The attempt is counted before the code is checked; it returns ErrTwoFALocked
// while a lockout is active.
func (t *TwoFA) ValidateTOTPAndUpdateUsage(code string) (bool, error) {
	if err := t.reserveVerificationAttempt(); err != nil {
		return false, err
	}

	now := time.Now()
	counter, matched := common.MatchTOTPCode(t.Secret, code, now)
	if !matched {
		return false, nil
	}

	// Consume the code's time step atomically so a code is accepted only once,
	// even when the same code is submitted concurrently. A replay stays counted
	// as the failed attempt reserved above.
	result := DB.Model(&TwoFA{}).
		Where("id = ? AND last_totp_counter < ?", t.Id, counter).
		Updates(map[string]any{
			"failed_attempts":   0,
			"locked_until":      nil,
			"last_used_at":      now,
			"last_totp_counter": counter,
		})
	if result.Error != nil {
		return false, result.Error
	}
	if result.RowsAffected == 0 {
		return false, nil
	}

	t.FailedAttempts = 0
	t.LockedUntil = nil
	t.LastUsedAt = &now
	t.LastTOTPCounter = counter
	return true, nil
}

// ReleaseTOTPCounter gives back the TOTP step consumed by this record when the
// sign-in it was meant to authorize did not complete, so the code can be retried.
// The compare-and-set leaves any later consumption untouched.
func (t *TwoFA) ReleaseTOTPCounter(previous int64) error {
	return DB.Model(&TwoFA{}).
		Where("id = ? AND last_totp_counter = ?", t.Id, t.LastTOTPCounter).
		Update("last_totp_counter", previous).Error
}

// ValidateBackupCodeAndUpdateUsage verifies a backup code and records the attempt.
// The attempt is counted before the code is checked; it returns ErrTwoFALocked
// while a lockout is active.
func (t *TwoFA) ValidateBackupCodeAndUpdateUsage(code string) (bool, error) {
	if err := t.reserveVerificationAttempt(); err != nil {
		return false, err
	}

	valid, err := ValidateBackupCode(t.UserId, code)
	if err != nil || !valid {
		return false, err
	}

	// On success, clear failed attempts and update the last-used time.
	now := time.Now()
	t.FailedAttempts = 0
	t.LockedUntil = nil
	t.LastUsedAt = &now

	if err := t.updateUsageState(); err != nil {
		return false, err
	}

	return true, nil
}

// GetTwoFAStats returns two-factor authentication statistics for administrators.
func GetTwoFAStats() (map[string]any, error) {
	var totalUsers, enabledUsers int64

	// Total users.
	if err := DB.Model(&User{}).Count(&totalUsers).Error; err != nil {
		return nil, err
	}

	// Users with two-factor authentication enabled.
	if err := DB.Model(&TwoFA{}).Where("is_enabled = true").Count(&enabledUsers).Error; err != nil {
		return nil, err
	}

	enabledRate := float64(0)
	if totalUsers > 0 {
		enabledRate = float64(enabledUsers) / float64(totalUsers) * 100
	}

	return map[string]any{
		"total_users":   totalUsers,
		"enabled_users": enabledUsers,
		"enabled_rate":  fmt.Sprintf("%.1f%%", enabledRate),
	}, nil
}
