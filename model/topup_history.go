package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/SuperMind/supermind/common"
	"gorm.io/gorm"
)

const manualCreditMessage = "Administrator completed the order, amount added: {{quota}}, payment amount: {{amount}}"

var errCreditLogConflict = errors.New("manual credit history does not match the order or request")

// ManualLog is NULL for legacy orders and after normal delivery. An offline
// repair replaces the pending event with a receipt, omitting the log payload.
type manualCreditLog struct {
	OrderID    int
	RequestID  string
	Quota      int
	Separate   bool
	Entry      *Log   `json:",omitempty"`
	RepairedAt int64  `json:",omitempty"`
	Operator   string `json:",omitempty"`
	Evidence   string `json:",omitempty"`
}

func (event manualCreditLog) validate(order *TopUp, entry *Log) error {
	if order.Status != common.TopUpStatusSuccess || event.OrderID != order.Id ||
		event.RequestID == "" || event.RequestID != entry.RequestId || entry.Type != LogTypeTopup ||
		entry.UserId != order.UserId || entry.CreatedAt != order.CompleteTime ||
		event.Quota <= 0 || event.Quota > common.MaxWalletQuota ||
		(order.PaymentProvider == PaymentProviderCreem && int64(event.Quota) != order.Amount) {
		return errCreditLogConflict
	}
	// The conversion rate may change after the credit. Compare the original
	// raw quota, never the display amount or today's exchange rate.
	var details struct {
		Parts []common.Message `json:"content_parts"`
	}
	if err := common.UnmarshalJsonStr(entry.Other, &details); err != nil || len(details.Parts) != 1 ||
		details.Parts[0].Key != manualCreditMessage || details.Parts[0].Quotas["quota"] != event.Quota {
		return errCreditLogConflict
	}
	return nil
}

// PendingManualLogRequest exposes only the correlation ID to offline tooling.
func (order *TopUp) PendingManualLogRequest() (string, error) {
	if order.ManualLog == nil {
		return "", nil
	}
	var event manualCreditLog
	if err := common.UnmarshalJsonStr(*order.ManualLog, &event); err != nil {
		return "", err
	}
	if event.Entry == nil && event.RepairedAt > 0 {
		return "", nil
	}
	if event.Entry == nil || event.RequestID == "" || event.OrderID != order.Id {
		return "", errCreditLogConflict
	}
	return event.RequestID, nil
}

// RepairManualTopUpLog requires all writers to be stopped. In particular,
// a missing row in a separate log DB is ambiguous while an INSERT can commit.
func RepairManualTopUpLog(id int, requestID, operator, evidence string) error {
	if id <= 0 || requestID == "" || strings.TrimSpace(operator) == "" || strings.TrimSpace(evidence) == "" {
		return errCreditLogConflict
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return errors.New("verify ClickHouse delivery separately")
	}
	var order TopUp
	if err := DB.First(&order, id).Error; err != nil {
		return err
	}
	return order.deliverManualLog(false, requestID, operator, evidence)
}

func (order *TopUp) deliverManualLog(first bool, requestID, operator, evidence string) error {
	if order.ManualLog == nil {
		return errCreditLogConflict
	}
	var event manualCreditLog
	if err := common.UnmarshalJsonStr(*order.ManualLog, &event); err != nil {
		return err
	}
	repair := requestID != ""
	if event.OrderID != order.Id || (repair && event.RequestID != requestID) {
		return errCreditLogConflict
	}
	if event.Entry == nil && event.RepairedAt > 0 {
		return nil
	}
	if event.Entry == nil || event.Entry.Id != 0 || event.Separate != (DB != LOG_DB) {
		return errCreditLogConflict
	}
	if err := event.validate(order, event.Entry); err != nil {
		return err
	}
	if event.Separate && !first && !repair {
		return errors.New("separate log delivery requires offline verification")
	}
	entry := event.Entry
	var receipt any
	if repair {
		event.Entry = nil
		event.Operator, event.Evidence, event.RepairedAt = operator, evidence, common.GetTimestamp()
		data, err := common.Marshal(event)
		if err != nil {
			return err
		}
		receipt = string(data)
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		claim := tx.Model(&TopUp{}).
			Where("id = ? AND user_id = ? AND status = ? AND manual_log = ?", order.Id, order.UserId, common.TopUpStatusSuccess, *order.ManualLog).
			UpdateColumn("manual_log", receipt)
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected != 1 {
			var current TopUp
			if err := tx.First(&current, order.Id).Error; err != nil {
				return err
			}
			if !repair && current.ManualLog == nil && current.Status == common.TopUpStatusSuccess {
				return nil // Another POST delivered the same event in the shared DB.
			}
			return errCreditLogConflict
		}
		dest := tx
		if event.Separate {
			dest = LOG_DB
		}
		if repair {
			var previous []Log
			if err := dest.Where("request_id = ?", requestID).Limit(2).Find(&previous).Error; err != nil {
				return err
			}
			if len(previous) > 1 {
				return fmt.Errorf("%w: multiple history rows", errCreditLogConflict)
			}
			if len(previous) == 1 {
				return event.validate(order, &previous[0])
			}
		}
		result := dest.Create(entry)
		if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
			return result.Error
		}
		return requireWalletWrite(result)
	})
}
