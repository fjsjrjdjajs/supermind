package model

import "gorm.io/gorm"

// ModelVendorPreview keeps the automatic suggestion separate from an inherited
// assignment. Only a saved positive ID can become a manual relationship.
type ModelVendorPreview struct {
	AutoVendor       *PricingVendor `json:"auto_vendor,omitempty"`
	InheritedRule    *Model         `json:"inherited_rule,omitempty"`
	InheritedVersion string         `json:"inherited_version"`
}

func modelVendorDirectory(db *gorm.DB) (map[int]*Vendor, error) {
	var vendors []Vendor
	if err := db.Select("id", "name", "icon").Find(&vendors).Error; err != nil {
		return nil, err
	}
	directory := make(map[int]*Vendor, len(vendors))
	for i := range vendors {
		directory[vendors[i].Id] = &vendors[i]
	}
	return directory, nil
}

func displayVendor(v *Vendor) *PricingVendor {
	if v == nil {
		return nil
	}
	return &PricingVendor{ID: v.Id, Name: v.Name, Icon: v.Icon}
}

func InheritedModelRules(db *gorm.DB, names []string) (map[string]*Model, error) {
	if len(names) == 0 {
		return nil, nil
	}
	var rules []Model
	if err := db.Where("name_rule <> ?", NameRuleExact).Order("id").Find(&rules).Error; err != nil {
		return nil, err
	}
	return resolveModelMetadata(rules, names), nil
}

func PreviewModelVendor(name string) (*ModelVendorPreview, error) {
	rules, err := InheritedModelRules(DB, []string{name})
	if err != nil {
		return nil, err
	}
	vendors, err := modelVendorDirectory(DB)
	if err != nil {
		return nil, err
	}
	rule := rules[name]
	return &ModelVendorPreview{
		AutoVendor:       displayVendor(AutomaticVendor(name, vendors)),
		InheritedRule:    rule,
		InheritedVersion: MetadataRecordVersion(rule, nil, nil),
	}, nil
}

// Reading the editor or catalog never materializes a directory entry.
func FillModelDisplayVendors(rows []*Model) error {
	directory, err := modelVendorDirectory(DB)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if row.UsesAutoVendor() && row.NameRule == NameRuleExact {
			row.DisplayVendor = displayVendor(AutomaticVendor(row.ModelName, directory))
		}
	}
	return nil
}
