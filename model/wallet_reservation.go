package model

import (
	"errors"
	"fmt"

	"github.com/SuperMind/supermind/common"
	"gorm.io/gorm"
)

const (
	WalletPending  = "pending"
	WalletSettled  = "settled"
	WalletRefunded = "refunded"
)

var (
	ErrWalletUncertain    = errors.New("wallet commit needs reconciliation")
	ErrWalletInsufficient = errors.New("wallet quota insufficient")
	ErrTokenInsufficient  = errors.New("token quota is not enough")
	ErrWalletConflict     = errors.New("wallet reservation has changed or already has a different outcome")
)

// WalletReservation is the durable identity of one hold. Channel retries can
// share a request ID. Never use that ID alone to release funds.
type WalletReservation struct {
	ID            string `gorm:"type:varchar(32);primaryKey"`
	RequestID     string `gorm:"type:varchar(64);index"`
	UserID        int
	TokenID       int
	ChannelID     int
	ModelName     string `gorm:"type:text"`
	Reserved      int
	Actual        int
	State         string `gorm:"type:varchar(16);index"`
	CreatedAt     int64
	UpdatedAt     int64
	TaskRowID     int64
	LogEnabled    bool
	SeparateLog   bool
	LogOperator   string `gorm:"size:128"`
	LogEvidence   string `gorm:"size:255"`
	LogRepairedAt int64
	LogPending    bool   `gorm:"index"`
	Operator      string `gorm:"size:128"`
	Evidence      string `gorm:"size:255"`
}

// A trigger can suppress an INSERT without reporting an SQL error.
func requireWalletWrite(result *gorm.DB) error {
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return fmt.Errorf("expected one wallet accounting row, wrote %d", result.RowsAffected)
	}
	return nil
}

func (r WalletReservation) pending(tx *gorm.DB) *gorm.DB {
	return tx.Model(&WalletReservation{}).
		Where("id = ? AND request_id = ? AND user_id = ? AND token_id = ? AND reserved = ? AND state = ?",
			r.ID, r.RequestID, r.UserID, r.TokenID, r.Reserved, WalletPending)
}

// Reserve increases a hold to an absolute target. Only post-delivery
// adjustments can incur wallet debt. A key limit always applies to a hold.
func (r *WalletReservation) Reserve(target int, requireFunds bool, tokenKey string) error {
	if r.ID == "" || r.RequestID == "" || r.UserID <= 0 || r.TokenID < 0 || target <= 0 || target > common.MaxQuota || target < r.Reserved || r.Reserved < 0 {
		return errors.New("invalid wallet reservation")
	}
	next := *r
	next.Reserved = target
	next.State = WalletPending
	next.SeparateLog = DB != LOG_DB
	var committing bool
	err := DB.Transaction(func(tx *gorm.DB) error {
		if r.Reserved == 0 {
			if err := requireWalletWrite(tx.Create(&next)); err != nil {
				return err
			}
		} else {
			if target == r.Reserved {
				return ErrWalletConflict
			}
			if err := quotaUpdateError(r.pending(tx).Update("reserved", target), true); err != nil {
				return err
			}
		}
		if err := r.adjust(tx, target-r.Reserved, requireFunds, nil); err != nil {
			return err
		}
		committing = true
		return nil
	})
	if err != nil {
		// A connection can fail after COMMIT. A retry of the same hold
		// may only succeed when the durable row matches this exact target.
		var existing WalletReservation
		if DB.Where("id = ?", r.ID).Limit(1).Find(&existing).Error != nil || existing.ID != r.ID ||
			existing.RequestID != r.RequestID || existing.UserID != r.UserID || existing.TokenID != r.TokenID ||
			existing.Reserved != target || existing.State != WalletPending {
			if committing {
				*r = next
				invalidateCommittedUserQuota(r.UserID)
				invalidateCommittedTokenQuota(tokenKey)
				common.SysError(common.LogText("unknown commit for wallet reservation %s: %v", r.ID, err))
				return ErrWalletUncertain
			}
			return err
		}
		next = existing
	}
	*r = next
	invalidateCommittedUserQuota(r.UserID)
	invalidateCommittedTokenQuota(tokenKey)
	return nil
}

// WalletOutcome identifies a final charge or a release. A zero-cost
// successful request can count towards usage without charging any quota.
type WalletOutcome struct {
	Refund       bool
	Actual       int
	CountRequest bool
	ChannelID    int
	Operator     string
	Evidence     string
	Task         *Task
	OmitColumns  []string
}

// Finish serializes competing decisions on the hold before touching balances.
// An accepted task and the charge that its poller can later reverse must
// become visible in the same commit.
func (r WalletReservation) Finish(out WalletOutcome, tokenKey string) error {
	if r.Reserved <= 0 || r.Reserved > common.MaxQuota || out.Actual < 0 || out.Actual > common.MaxQuota ||
		(out.Refund && (out.Actual != 0 || out.CountRequest || out.Task != nil)) || (out.Actual > 0 && !out.CountRequest) {
		return errors.New("invalid wallet outcome")
	}
	state := WalletSettled
	if out.Refund {
		state = WalletRefunded
	}
	var committing bool
	err := DB.Transaction(func(tx *gorm.DB) error {
		update := r.pending(tx).Updates(map[string]any{
			"state": state, "actual": out.Actual, "channel_id": out.ChannelID, "operator": out.Operator, "evidence": out.Evidence,
			"log_pending": !out.Refund && r.LogEnabled,
		})
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return ErrWalletConflict
		}
		if err := r.adjust(tx, out.Actual-r.Reserved, false, &out); err != nil {
			return err
		}
		if out.Actual > 0 && out.ChannelID > 0 {
			result := tx.Model(&Channel{}).Where("id = ?", out.ChannelID).Update("used_quota", gorm.Expr("used_quota + ?", out.Actual))
			if err := quotaUpdateError(result, out.Operator != ""); err != nil {
				return err
			}
		}
		if out.Task != nil {
			if out.Task.UserId != r.UserID || out.Task.Quota != out.Actual || out.Task.ChannelId != out.ChannelID {
				return ErrWalletConflict
			}
			if err := requireWalletWrite(tx.Omit(out.OmitColumns...).Create(out.Task)); err != nil {
				return err
			}
			if out.Task.ID == 0 {
				return ErrWalletConflict
			}
			if err := requireWalletWrite(tx.Model(&WalletReservation{}).Where("id = ?", r.ID).Update("task_row_id", out.Task.ID)); err != nil {
				return err
			}
		}
		committing = true
		return nil
	})
	if err != nil {
		var saved WalletReservation
		if DB.Where("id = ?", r.ID).Take(&saved).Error != nil || saved.State != state || saved.Actual != out.Actual ||
			saved.RequestID != r.RequestID || saved.Reserved != r.Reserved || saved.UserID != r.UserID || saved.TokenID != r.TokenID ||
			saved.ChannelID != out.ChannelID || saved.Operator != out.Operator || saved.Evidence != out.Evidence ||
			(out.Task == nil && saved.TaskRowID != 0) || (out.Task != nil && (saved.TaskRowID == 0 || saved.TaskRowID != out.Task.ID)) {
			if committing {
				invalidateCommittedUserQuota(r.UserID)
				invalidateCommittedTokenQuota(tokenKey)
				common.SysError(common.LogText("unknown %s commit for wallet reservation %s: %v", state, r.ID, err))
				return ErrWalletUncertain
			}
			return err
		}
	}
	invalidateCommittedUserQuota(r.UserID)
	invalidateCommittedTokenQuota(tokenKey)
	return nil
}

func (r WalletReservation) adjust(tx *gorm.DB, delta int, requireFunds bool, outcome *WalletOutcome) error {
	reserving := outcome == nil
	count := !reserving && outcome.CountRequest
	if delta == 0 && !count {
		return nil
	}
	users := tx.Model(&User{}).Where("id = ?", r.UserID)
	if !reserving {
		users = users.Unscoped()
	}
	if requireFunds {
		users = users.Where("quota >= ?", delta)
	}
	if delta < 0 {
		users = users.Where("quota <= ?", common.MaxWalletQuota+delta)
	}
	updates := map[string]any{"quota": gorm.Expr("quota - ?", delta)}
	if count {
		updates["used_quota"] = gorm.Expr("used_quota + ?", outcome.Actual)
		updates["request_count"] = gorm.Expr("request_count + 1")
	}
	result := users.Updates(updates)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		if requireFunds {
			var current User
			if err := tx.Select("id").Take(&current, r.UserID).Error; err != nil {
				return err
			}
			return ErrWalletInsufficient
		}
		return fmt.Errorf("wallet %d missing or refund exceeds wallet limit", r.UserID)
	}
	if delta == 0 || r.TokenID == 0 {
		return nil
	}
	keys := tx.Model(&Token{}).Where("id = ? AND user_id = ?", r.TokenID, r.UserID)
	if reserving {
		keys = keys.Where("(unlimited_quota = ? OR remain_quota >= ?)", true, delta)
	} else {
		// A key deleted while the provider was working is still part of
		// the accounting record. Never restore its status or visibility.
		keys = keys.Unscoped()
	}
	result = keys.Updates(map[string]any{
		"remain_quota":  gorm.Expr("remain_quota - ?", delta),
		"used_quota":    gorm.Expr("used_quota + ?", delta),
		"accessed_time": common.GetTimestamp(),
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrTokenInsufficient
	}
	return nil
}

// WriteLog claims the pending entry under a primary DB write lock. When the
// databases are separate a crash can lose the acknowledgement after INSERT.
// Only offline reconciliation can retry delivery, after all writers drain.
func (r WalletReservation) WriteLog(entry *Log) error {
	repair := entry == nil
	if r.SeparateLog != (DB != LOG_DB) {
		return errors.New("log database configuration differs from reservation")
	}
	if repair && (r.LogOperator == "" || r.LogEvidence == "") {
		return errors.New("missing log reconciliation audit")
	}
	if repair && common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return errors.New("verify ClickHouse delivery separately before clearing the pending record")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		updates := map[string]any{"log_pending": false}
		if repair {
			updates["log_operator"] = r.LogOperator
			updates["log_evidence"] = r.LogEvidence
			updates["log_repaired_at"] = common.GetTimestamp()
		}
		claim := tx.Model(&WalletReservation{}).
			Where("id = ? AND state = ? AND log_pending = ? AND user_id = ? AND request_id = ? AND actual = ?", r.ID, WalletSettled, true, r.UserID, r.RequestID, r.Actual).
			UpdateColumns(updates)
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected != 1 {
			var current WalletReservation
			if err := tx.Where("id = ?", r.ID).Take(&current).Error; err != nil {
				return err
			}
			if current.State == WalletSettled && !current.LogPending && r.RequestID == current.RequestID && current.Actual == r.Actual && current.UserID == r.UserID {
				return nil
			}
			return ErrWalletConflict
		}
		dest := LOG_DB
		if dest == DB {
			dest = tx
		}
		if !repair {
			if entry.UserId != r.UserID || entry.Quota != r.Actual || entry.RequestId != r.RequestID || entry.Other == "" {
				return ErrWalletConflict
			}
			result := dest.Create(entry)
			if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
				return result.Error
			}
			return requireWalletWrite(result)
		}
		var previous []Log
		if err := dest.Where("request_id = ? AND type = ?", r.RequestID, LogTypeConsume).Find(&previous).Error; err != nil {
			return err
		}
		matched := false
		for _, log := range previous {
			var details struct {
				Admin struct {
					ReservationID string `json:"wallet_reservation_id"`
				} `json:"admin_info"`
			}
			if err := common.UnmarshalJsonStr(log.Other, &details); err != nil {
				return err
			}
			if details.Admin.ReservationID != r.ID {
				continue
			}
			if matched || log.RequestId != r.RequestID || log.ChannelId != r.ChannelID || log.UserId != r.UserID || log.Quota != r.Actual || log.TokenId != r.TokenID {
				return ErrWalletConflict
			}
			matched = true
		}
		if matched {
			return nil
		}
		other := NewLogOther()
		other.SetAdmin("wallet_reservation_id", r.ID)
		other.SetAdmin("recovered", true)
		log := Log{UserId: r.UserID, TokenId: r.TokenID, ChannelId: r.ChannelID, RequestId: r.RequestID, ModelName: r.ModelName, Type: LogTypeConsume, Quota: r.Actual, CreatedAt: r.UpdatedAt, Other: other.JSONString()}
		return requireWalletWrite(dest.Create(&log))
	})
}

// OpenWalletDatabases uses the gateway's database configuration without
// starting migrations, HTTP handlers, polling or any background writers.
func OpenWalletDatabases() error {
	primary, kind, err := chooseDB("SQL_DSN", false)
	if err != nil {
		return err
	}
	logs, logKind := primary, kind
	if !sharedLogDatabase(kind) {
		logs, logKind, err = chooseDB("LOG_SQL_DSN", true)
		if err != nil {
			_ = closeDB(primary)
			return err
		}
	}
	DB, LOG_DB = primary, logs
	common.SetDatabaseTypes(kind, logKind)
	initCol()
	return nil
}

func UnresolvedWalletReservations() *gorm.DB {
	return DB.Model(&WalletReservation{}).Where("state = ? OR log_pending = ?", WalletPending, true)
}
